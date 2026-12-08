import { v7 as uuidv7 } from 'uuid';
import { canInviteRole } from '../../config/permissions.js';
import { INVITE_TTL_MS, MAX_PENDING_INVITES } from '../../config/invites.js';
import { limitsFor } from '../../config/plans.js';
import type { Database } from '../../database/client.js';
import { lockOrganization } from '../../database/locks.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { generateSessionToken, hashToken } from '../../lib/tokens.js';
import type { AuditService } from '../audit/index.js';
import type { OrganizationMembership } from '../organizations/organizations.model.js';
import { invitesMessages } from './invites.messages.js';
import {
  toInviteResponse,
  type CreateInviteBody,
  type CreateInviteResponse,
  type InviteListResponse,
} from './invites.model.js';
import {
  countMembers,
  countPendingInvites,
  insertInvite,
  listPendingInvites,
  revokePendingInvite,
} from './invites.repository.js';

export interface InvitesServiceDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  webOrigin: string;
}

export interface InviteActor {
  userId: string;
  membership: OrganizationMembership;
  ip: string | undefined;
}

export const createInvitesService = ({ db, clock, audit, webOrigin }: InvitesServiceDeps) => {
  const list = async (organizationId: string): Promise<InviteListResponse> => {
    const rows = await listPendingInvites(db, organizationId, clock());
    return { items: rows.map(toInviteResponse) };
  };

  const create = async (
    { userId, membership, ip }: InviteActor,
    { role, label }: CreateInviteBody,
  ): Promise<CreateInviteResponse> => {
    if (!canInviteRole(membership.role, role)) {
      throw new AppError(403, 'FORBIDDEN', messages.FORBIDDEN);
    }
    const organization = membership.organization;
    const token = generateSessionToken();
    const now = clock();

    const invite = await db.transaction(async (tx) => {
      await lockOrganization(tx, organization.id);
      const pending = await countPendingInvites(tx, organization.id, now);
      if (pending >= MAX_PENDING_INVITES) {
        throw new AppError(422, 'LIMIT_INVITES', invitesMessages.LIMIT_INVITES);
      }
      const used = (await countMembers(tx, organization.id)) + pending;
      const limit = limitsFor(organization.plan).members;
      if (used >= limit) {
        throw new AppError(422, 'PLAN_LIMIT_REACHED', messages.PLAN_LIMIT_REACHED, {
          limit,
          used,
        });
      }
      const created = await insertInvite(tx, organization.id, {
        id: uuidv7(),
        tokenHash: hashToken(token),
        role,
        label: label ?? null,
        createdBy: userId,
        expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        createdAt: now,
      });
      if (!created) {
        throw new AppError(500, 'INTERNAL_ERROR', messages.INTERNAL_ERROR);
      }
      await audit.record(tx, {
        organizationId: organization.id,
        type: 'invite.created',
        actorUserId: userId,
        targetType: 'invite',
        targetId: created.id,
        metadata: { role, label: created.label },
        ...(ip === undefined ? {} : { ip }),
      });
      return created;
    });

    return { invite: toInviteResponse(invite), token, url: `${webOrigin}/invite/${token}` };
  };

  const revoke = async (
    { userId, membership, ip }: InviteActor,
    inviteId: string,
  ): Promise<void> => {
    const organizationId = membership.organization.id;
    await db.transaction(async (tx) => {
      const revoked = await revokePendingInvite(tx, organizationId, inviteId, clock());
      if (!revoked) {
        throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
      }
      await audit.record(tx, {
        organizationId,
        type: 'invite.revoked',
        actorUserId: userId,
        targetType: 'invite',
        targetId: revoked.id,
        metadata: { role: revoked.role, label: revoked.label },
        ...(ip === undefined ? {} : { ip }),
      });
    });
  };

  return { list, create, revoke };
};

export type InvitesService = ReturnType<typeof createInvitesService>;
