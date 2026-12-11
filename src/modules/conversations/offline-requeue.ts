import type { Logger } from 'pino';
import { OFFLINE_REQUEUE } from '../../config/conversations.js';
import type { Database } from '../../database/client.js';
import type { Timers } from '../../lib/timers.js';
import type { ConversationRequeue } from './conversation-requeue.js';
import { listMembershipsWithAssigned } from './requeue.repository.js';

export interface OfflineRequeueDeps {
  db: Database;
  requeue: Pick<ConversationRequeue, 'requeueMember'>;
  isOffline: (membershipId: string) => boolean;
  timers: Timers;
  logger: Logger;
  graceMs?: number;
  requeueAfterMs?: number;
}

interface OfflineMember {
  organizationId: string;
  membershipId: string;
}

export const createOfflineRequeue = ({
  db,
  requeue,
  isOffline,
  timers,
  logger,
  graceMs = OFFLINE_REQUEUE.graceMs,
  requeueAfterMs = OFFLINE_REQUEUE.requeueAfterMs,
}: OfflineRequeueDeps) => {
  const pending = new Map<string, () => void>();

  const cancel = (membershipId: string): void => {
    pending.get(membershipId)?.();
    pending.delete(membershipId);
  };

  const fire = ({ organizationId, membershipId }: OfflineMember): void => {
    pending.delete(membershipId);
    if (!isOffline(membershipId)) return;
    requeue
      .requeueMember({ organizationId, membershipId, key: 'requeued_offline' })
      .catch((error: unknown) => {
        logger.error({ err: error }, 'offline requeue failed');
      });
  };

  const schedule = (member: OfflineMember, delayMs = requeueAfterMs): void => {
    cancel(member.membershipId);
    pending.set(
      member.membershipId,
      timers.set(() => {
        fire(member);
      }, delayMs),
    );
  };

  const bootstrap = async (): Promise<void> => {
    for (const member of await listMembershipsWithAssigned(db)) {
      if (isOffline(member.membershipId)) schedule(member, graceMs + requeueAfterMs);
    }
  };

  const stop = (): void => {
    for (const membershipId of [...pending.keys()]) cancel(membershipId);
  };

  return { schedule, bootstrap, stop };
};

export type OfflineRequeue = ReturnType<typeof createOfflineRequeue>;
