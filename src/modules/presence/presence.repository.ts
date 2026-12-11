import { eq, sql } from 'drizzle-orm';
import type { PresenceStatus } from '../../config/conversations.js';
import type { Database } from '../../database/client.js';
import { memberships, users } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export interface PresenceRow {
  membershipId: string;
  displayName: string;
  lastSeenAt: Date | null;
}

export const findChosenPresence = async (
  db: Database,
  organizationId: string,
  membershipId: string,
): Promise<PresenceStatus> => {
  const [row] = await db
    .select({ presence: memberships.presence })
    .from(memberships)
    .where(scoped(db, organizationId).within(memberships, eq(memberships.id, membershipId)))
    .limit(1);
  return row?.presence ?? 'online';
};

export const saveChosenPresence = async (
  db: Database,
  organizationId: string,
  membershipId: string,
  presence: PresenceStatus,
): Promise<void> => {
  await scoped(db, organizationId).update(
    memberships,
    { presence },
    eq(memberships.id, membershipId),
  );
};

export const saveLastSeen = async (
  db: Database,
  organizationId: string,
  membershipId: string,
  lastSeenAt: Date,
): Promise<void> => {
  await scoped(db, organizationId).update(
    memberships,
    { lastSeenAt },
    eq(memberships.id, membershipId),
  );
};

export const listPresenceRows = (db: Database, organizationId: string): Promise<PresenceRow[]> =>
  db
    .select({
      membershipId: memberships.id,
      displayName: sql<string>`coalesce(${memberships.displayName}, ${users.name})`,
      lastSeenAt: memberships.lastSeenAt,
    })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(scoped(db, organizationId).within(memberships, undefined))
    .orderBy(memberships.createdAt, memberships.id);
