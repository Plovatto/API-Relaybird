import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import {
  anonymizeUser,
  deleteUserMemberships,
  deleteUserRecoveryCodes,
  deleteUserSessions,
  ownsActiveOrganization,
} from './account-deletion.repository.js';
import { findUserById } from './auth.repository.js';
import type { LoginAttempts } from './login-attempts.service.js';

export interface AccountDeletionServiceDeps {
  db: Database;
  clock: Clock;
  loginAttempts: LoginAttempts;
  realtime?: RealtimeHub;
}

export const createAccountDeletionService = ({
  db,
  clock,
  loginAttempts,
  realtime = noopRealtimeHub,
}: AccountDeletionServiceDeps) => {
  const deleteAccount = async (
    userId: string,
    password: string,
    ip: string | undefined,
  ): Promise<void> => {
    const user = await findUserById(db, userId);
    if (!user) {
      throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    }
    await loginAttempts.confirmPassword(user, password, ip);
    const droppedSessionIds = await db.transaction(async (tx) => {
      if (await ownsActiveOrganization(tx, userId)) {
        throw new AppError(403, 'OWNER_REQUIRED', messages.OWNER_REQUIRED);
      }
      await deleteUserMemberships(tx, userId);
      await deleteUserRecoveryCodes(tx, userId);
      const sessionIds = await deleteUserSessions(tx, userId);
      await anonymizeUser(tx, userId, clock());
      return sessionIds;
    });
    realtime.disconnectSessions(droppedSessionIds);
  };

  return { deleteAccount };
};

export type AccountDeletionService = ReturnType<typeof createAccountDeletionService>;
