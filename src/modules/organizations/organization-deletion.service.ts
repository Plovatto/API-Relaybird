import type { Database } from '../../database/client.js';
import { enqueue } from '../../jobs/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import { findUserById } from '../auth/auth.repository.js';
import type { LoginAttempts } from '../auth/login-attempts.service.js';
import { ORGANIZATION_PURGE_JOB } from './organization-deletion.job.js';
import { markOrganizationDeleted } from './organization-deletion.repository.js';
import type { OrganizationMembership } from './organizations.model.js';

export interface OrganizationDeletionServiceDeps {
  db: Database;
  clock: Clock;
  loginAttempts: LoginAttempts;
  realtime?: RealtimeHub;
}

export const createOrganizationDeletionService = ({
  db,
  clock,
  loginAttempts,
  realtime = noopRealtimeHub,
}: OrganizationDeletionServiceDeps) => {
  const deleteOrganization = async (
    membership: OrganizationMembership,
    userId: string,
    input: { name: string; password: string },
    ip: string | undefined,
  ): Promise<void> => {
    const { organization } = membership;
    if (input.name !== organization.name) {
      throw new AppError(400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED, {
        fields: { name: 'mismatch' },
      });
    }
    const user = await findUserById(db, userId);
    if (!user) {
      throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    }
    await loginAttempts.confirmPassword(user, input.password, ip);
    await db.transaction(async (tx) => {
      if (!(await markOrganizationDeleted(tx, organization.id, clock()))) {
        throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
      }
      await enqueue(tx, {
        type: ORGANIZATION_PURGE_JOB,
        payload: { organizationId: organization.id },
      });
    });
    realtime.closeOrganization(organization.id);
  };

  return { deleteOrganization };
};

export type OrganizationDeletionService = ReturnType<typeof createOrganizationDeletionService>;
