import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import type { AuditService } from '../audit/index.js';
import { findUserById } from '../auth/auth.repository.js';
import type { LoginAttempts } from '../auth/login-attempts.service.js';
import { findMember, updateMemberRole } from '../members/members.repository.js';
import type { TransferOwnershipBody } from './ownership-transfer.model.js';
import { MAX_OWNED_ORGANIZATIONS, type OrganizationMembership } from './organizations.model.js';
import { organizationsMessages } from './organizations.messages.js';
import { countOwnedOrganizations, lockUserOrganizations } from './organizations.repository.js';

export interface OwnershipTransferServiceDeps {
  db: Database;
  clock: Clock;
  loginAttempts: LoginAttempts;
  audit: AuditService;
}

export const createOwnershipTransferService = ({
  db,
  clock,
  loginAttempts,
  audit,
}: OwnershipTransferServiceDeps) => {
  const transferOwnership = async (
    membership: OrganizationMembership,
    userId: string,
    input: TransferOwnershipBody,
    ip: string | undefined,
  ): Promise<void> => {
    const organizationId = membership.organization.id;
    const user = await findUserById(db, userId);
    if (!user) {
      throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    }
    await loginAttempts.confirmPassword(user, input.password, ip);
    await db.transaction(async (tx) => {
      const target = await findMember(tx, organizationId, input.memberId);
      if (!target) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
      if (target.role !== 'admin') {
        throw new AppError(400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED, {
          fields: { memberId: 'not_admin' },
        });
      }
      await lockUserOrganizations(tx, target.userId);
      if ((await countOwnedOrganizations(tx, target.userId)) >= MAX_OWNED_ORGANIZATIONS) {
        throw new AppError(422, 'LIMIT_ORGANIZATIONS', organizationsMessages.LIMIT_ORGANIZATIONS);
      }
      const now = clock();
      const demoted = await updateMemberRole(
        tx,
        organizationId,
        membership.membershipId,
        'admin',
        now,
      );
      const promoted = await updateMemberRole(tx, organizationId, target.id, 'owner', now);
      if (!demoted || !promoted) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
      await audit.record(tx, {
        organizationId,
        type: 'org.ownership_transferred',
        actorUserId: userId,
        targetType: 'member',
        targetId: target.id,
        metadata: { fromUserId: userId, toUserId: target.userId },
        ...(ip ? { ip } : {}),
      });
    });
  };

  return { transferOwnership };
};

export type OwnershipTransferService = ReturnType<typeof createOwnershipTransferService>;
