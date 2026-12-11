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
  listUserMemberships,
  ownsActiveOrganization,
} from './account-deletion.repository.js';
import {
  createConversationRequeue,
  type InactivityPort,
  type RequeuedConversation,
} from '../conversations/index.js';
import type { LoginAttempts } from './login-attempts.service.js';

export interface AccountDeletionServiceDeps {
  db: Database;
  clock: Clock;
  loginAttempts: LoginAttempts;
  realtime?: RealtimeHub;
  inactivity?: Pick<InactivityPort, 'poke'>;
}

export const createAccountDeletionService = ({
  db,
  clock,
  loginAttempts,
  realtime = noopRealtimeHub,
  inactivity,
}: AccountDeletionServiceDeps) => {
  const requeue = createConversationRequeue({
    db,
    clock,
    realtime,
    ...(inactivity ? { inactivity } : {}),
  });

  const deleteAccount = async (
    userId: string,
    password: string,
    ip: string | undefined,
  ): Promise<void> => {
    await loginAttempts.confirmUserPassword(userId, password, ip);
    const { droppedSessionIds, requeued } = await db.transaction(async (tx) => {
      if (await ownsActiveOrganization(tx, userId)) {
        throw new AppError(403, 'OWNER_REQUIRED', messages.OWNER_REQUIRED);
      }
      const released: RequeuedConversation[] = [];
      for (const { id, organizationId } of await listUserMemberships(tx, userId)) {
        released.push(
          ...(await requeue.requeueAssigned(tx, {
            organizationId,
            membershipId: id,
            key: 'requeued_member_removed',
          })),
        );
      }
      await deleteUserMemberships(tx, userId);
      await deleteUserRecoveryCodes(tx, userId);
      const sessionIds = await deleteUserSessions(tx, userId);
      await anonymizeUser(tx, userId, clock());
      return { droppedSessionIds: sessionIds, requeued: released };
    });
    await requeue.publish(requeued);
    realtime.disconnectSessions(droppedSessionIds);
  };

  return { deleteAccount };
};

export type AccountDeletionService = ReturnType<typeof createAccountDeletionService>;
