import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { users, type User } from '../../database/schema/index.js';

export const updateUserProfile = async (
  db: Database,
  id: string,
  changes: { [Key in 'name' | 'locale' | 'theme']?: User[Key] | undefined },
  now: Date,
): Promise<User | undefined> => {
  const [updated] = await db
    .update(users)
    .set({ ...changes, updatedAt: now })
    .where(and(eq(users.id, id), isNull(users.deletedAt)))
    .returning();
  return updated;
};

export const updateUserPasswordHash = async (
  db: Database,
  id: string,
  passwordHash: string,
  now: Date,
): Promise<User | undefined> => {
  const [updated] = await db
    .update(users)
    .set({ passwordHash, updatedAt: now })
    .where(and(eq(users.id, id), isNull(users.deletedAt)))
    .returning();
  return updated;
};
