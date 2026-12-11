import { eq } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { ownsActiveOrganizationCondition } from '../../database/ownership.js';
import {
  memberships,
  organizations,
  recoveryCodes,
  sessions,
  users,
} from '../../database/schema/index.js';

export const ownsActiveOrganization = async (db: Database, userId: string): Promise<boolean> => {
  const owned = await db
    .select({ id: memberships.id })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(ownsActiveOrganizationCondition(userId))
    .limit(1);
  return owned.length > 0;
};

export const listUserMemberships = (
  db: Database,
  userId: string,
): Promise<{ id: string; organizationId: string }[]> =>
  db
    .select({ id: memberships.id, organizationId: memberships.organizationId })
    .from(memberships)
    .where(eq(memberships.userId, userId));

export const deleteUserMemberships = async (db: Database, userId: string): Promise<void> => {
  await db.delete(memberships).where(eq(memberships.userId, userId));
};

export const deleteUserRecoveryCodes = async (db: Database, userId: string): Promise<void> => {
  await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
};

export const deleteUserSessions = async (db: Database, userId: string): Promise<string[]> => {
  const deleted = await db
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ id: sessions.id });
  return deleted.map((row) => row.id);
};

export const anonymizeUser = async (db: Database, userId: string, now: Date): Promise<void> => {
  await db
    .update(users)
    .set({
      email: `deleted+${userId}@invalid`,
      name: '',
      passwordHash: '',
      deletedAt: now,
      updatedAt: now,
    })
    .where(eq(users.id, userId));
};
