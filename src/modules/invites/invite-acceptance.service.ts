import { v7 as uuidv7 } from 'uuid';
import { permissionsFor } from '../../config/permissions.js';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { hashToken } from '../../lib/tokens.js';
import { toOrganizationSummary } from '../auth/auth.service.js';
import type { AuditService } from '../audit/index.js';
import { MAX_JOINED_ORGANIZATIONS } from '../organizations/organizations.model.js';
import {
  countJoinedOrganizations,
  findActiveMembership,
  insertMembership,
  lockUserOrganizations,
} from '../organizations/organizations.repository.js';
import { invitesMessages } from './invites.messages.js';
import {
  toInvitePreview,
  type AcceptInviteResponse,
  type InvitePreviewResponse,
} from './invites.model.js';
import {
  consumePendingInvite,
  findPendingInviteByTokenHash,
  lockPendingInviteByTokenHash,
} from './invites.repository.js';

export interface InviteAcceptanceServiceDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
}

export interface InviteAcceptor {
  userId: string;
  ip: string | undefined;
}

const invalidInvite = () => new AppError(410, 'INVITE_INVALID', invitesMessages.INVITE_INVALID);

export const createInviteAcceptanceService = ({
  db,
  clock,
  audit,
}: InviteAcceptanceServiceDeps) => {
  const preview = async (token: string): Promise<InvitePreviewResponse> => {
    const found = await findPendingInviteByTokenHash(db, hashToken(token), clock());
    if (!found) throw invalidInvite();
    return toInvitePreview(found.invite, found.organization);
  };

  const accept = async (
    { userId, ip }: InviteAcceptor,
    token: string,
  ): Promise<AcceptInviteResponse> =>
    db.transaction(async (tx) => {
      const now = clock();
      const found = await lockPendingInviteByTokenHash(tx, hashToken(token), now);
      if (!found) throw invalidInvite();
      const { invite, organization } = found;

      if (await findActiveMembership(tx, organization.id, userId)) {
        throw new AppError(409, 'ALREADY_MEMBER', invitesMessages.ALREADY_MEMBER);
      }
      await lockUserOrganizations(tx, userId);
      if ((await countJoinedOrganizations(tx, userId)) >= MAX_JOINED_ORGANIZATIONS) {
        throw new AppError(422, 'LIMIT_ORGANIZATIONS', invitesMessages.LIMIT_ORGANIZATIONS);
      }

      const consumed = await consumePendingInvite(tx, invite.id, userId, now);
      if (!consumed) throw invalidInvite();
      await insertMembership(tx, {
        id: uuidv7(),
        organizationId: organization.id,
        userId,
        role: invite.role,
      });
      await audit.record(tx, {
        organizationId: organization.id,
        type: 'invite.accepted',
        actorUserId: userId,
        targetType: 'invite',
        targetId: invite.id,
        metadata: { role: invite.role, label: invite.label },
        ...(ip === undefined ? {} : { ip }),
      });
      return {
        organization: toOrganizationSummary(organization),
        role: invite.role,
        permissions: permissionsFor(invite.role),
      };
    });

  return { preview, accept };
};

export type InviteAcceptanceService = ReturnType<typeof createInviteAcceptanceService>;
