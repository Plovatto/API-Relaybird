import type { Logger } from 'pino';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { systemTimers, type Timers } from '../../lib/timers.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import { STAFF_EVENTS } from '../../sockets/staff-contracts.js';
import type { StaffSocketPort } from '../../sockets/staff-port.js';
import type { PresenceListResponse } from './presence.model.js';
import {
  findChosenPresence,
  listPresenceRows,
  saveChosenPresence,
  saveLastSeen,
} from './presence.repository.js';
import { createPresenceTracker } from './presence.tracker.js';

export interface PresenceServiceDeps {
  db: Database;
  clock: Clock;
  realtime: RealtimeHub;
  logger: Logger;
  timers?: Timers;
  graceMs?: number;
}

export const createPresenceService = ({
  db,
  clock,
  realtime,
  logger,
  timers = systemTimers,
  graceMs,
}: PresenceServiceDeps) => {
  const tracker = createPresenceTracker({
    store: {
      loadChosen: (member) => findChosenPresence(db, member.organizationId, member.membershipId),
      saveChosen: (member, status) =>
        saveChosenPresence(db, member.organizationId, member.membershipId, status),
      touchLastSeen: (member, at) =>
        saveLastSeen(db, member.organizationId, member.membershipId, at),
    },
    publish: (member, status) => {
      realtime.publishToOrganization(member.organizationId, STAFF_EVENTS.presenceUpdate, {
        membershipId: member.membershipId,
        status,
      });
    },
    clock,
    timers,
    logger,
    ...(graceMs === undefined ? {} : { graceMs }),
  });

  const list = async (organizationId: string): Promise<PresenceListResponse> => ({
    items: (await listPresenceRows(db, organizationId)).map((row) => ({
      membershipId: row.membershipId,
      displayName: row.displayName,
      status: tracker.statusOf(row.membershipId),
      lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    })),
  });

  const socketHandlers: Parameters<StaffSocketPort['bind']>[0] = {
    handlePresence: async ({ member, status }) =>
      (await tracker.choose(member, status)) ? { ok: true } : { ok: false, code: 'NOT_FOUND' },
    onMembershipJoined: (member) => {
      tracker.join(member);
    },
    onSocketClosed: (member) => {
      tracker.close(member);
    },
  };

  return {
    list,
    socketHandlers,
    countOnlineMembers: tracker.countOnline,
    onOffline: tracker.onOffline,
    statusOf: tracker.statusOf,
  };
};

export type PresenceService = ReturnType<typeof createPresenceService>;
