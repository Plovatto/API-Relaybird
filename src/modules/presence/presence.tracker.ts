import type { Logger } from 'pino';
import { OFFLINE_REQUEUE, type PresenceStatus } from '../../config/conversations.js';
import type { Clock } from '../../lib/clock.js';
import type { Timers } from '../../lib/timers.js';

export type PresenceState = PresenceStatus | 'offline';

export interface PresenceMember {
  membershipId: string;
  organizationId: string;
  userId: string;
}

export interface PresenceStore {
  loadChosen(member: PresenceMember): Promise<PresenceStatus>;
  saveChosen(member: PresenceMember, status: PresenceStatus): Promise<void>;
  touchLastSeen(member: PresenceMember, at: Date): Promise<void>;
}

export interface PresenceTrackerDeps {
  store: PresenceStore;
  publish: (member: PresenceMember, status: PresenceState) => void;
  clock: Clock;
  timers: Timers;
  logger: Logger;
  graceMs?: number;
}

interface Entry {
  member: PresenceMember;
  sockets: number;
  status: PresenceStatus;
  cancelGrace: (() => void) | undefined;
}

export const createPresenceTracker = ({
  store,
  publish,
  clock,
  timers,
  logger,
  graceMs = OFFLINE_REQUEUE.graceMs,
}: PresenceTrackerDeps) => {
  const entries = new Map<string, Entry>();
  const queues = new Map<string, Promise<unknown>>();
  const offlineListeners: ((member: PresenceMember) => void)[] = [];

  const run = <T>(membershipId: string, task: () => Promise<T>): Promise<T> => {
    const result = (queues.get(membershipId) ?? Promise.resolve()).then(task);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    queues.set(membershipId, settled);
    void settled.then(() => {
      if (queues.get(membershipId) === settled) queues.delete(membershipId);
    });
    return result;
  };

  const runQuietly = (membershipId: string, task: () => Promise<void>): void => {
    run(membershipId, task).catch((error: unknown) => {
      logger.error({ err: error }, 'presence update failed');
    });
  };

  const expire = (entry: Entry): void => {
    const { member } = entry;
    runQuietly(member.membershipId, () => {
      if (entry.sockets > 0 || entries.get(member.membershipId) !== entry) {
        return Promise.resolve();
      }
      entries.delete(member.membershipId);
      publish(member, 'offline');
      for (const listener of offlineListeners) listener(member);
      return Promise.resolve();
    });
  };

  const join = (member: PresenceMember): void => {
    runQuietly(member.membershipId, async () => {
      const existing = entries.get(member.membershipId);
      if (existing) {
        existing.sockets += 1;
        existing.cancelGrace?.();
        existing.cancelGrace = undefined;
        return;
      }
      const status = await store.loadChosen(member);
      await store.touchLastSeen(member, clock());
      entries.set(member.membershipId, { member, sockets: 1, status, cancelGrace: undefined });
      publish(member, status);
    });
  };

  const close = (member: PresenceMember): void => {
    runQuietly(member.membershipId, async () => {
      const entry = entries.get(member.membershipId);
      if (!entry || entry.sockets === 0) return;
      entry.sockets -= 1;
      if (entry.sockets > 0) return;
      entry.cancelGrace = timers.set(() => {
        expire(entry);
      }, graceMs);
      await store.touchLastSeen(member, clock());
    });
  };

  const choose = (member: PresenceMember, status: PresenceStatus): Promise<boolean> =>
    run(member.membershipId, async () => {
      const entry = entries.get(member.membershipId);
      if (!entry) return false;
      await store.saveChosen(member, status);
      if (entry.status !== status) {
        entry.status = status;
        publish(member, status);
      }
      return true;
    });

  const statusOf = (membershipId: string): PresenceState =>
    entries.get(membershipId)?.status ?? 'offline';

  const countOnline = (organizationId: string): number => {
    let online = 0;
    for (const { member, status } of entries.values()) {
      if (member.organizationId === organizationId && status === 'online') online += 1;
    }
    return online;
  };

  const onOffline = (listener: (member: PresenceMember) => void): void => {
    offlineListeners.push(listener);
  };

  return { join, close, choose, statusOf, countOnline, onOffline };
};

export type PresenceTracker = ReturnType<typeof createPresenceTracker>;
