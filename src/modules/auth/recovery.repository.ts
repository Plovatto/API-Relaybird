import { and, count, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { recoveryCodes, users, type RecoveryCode } from '../../database/schema/index.js';

export const listUnusedRecoveryCodes = (db: Database, userId: string): Promise<RecoveryCode[]> =>
  db
    .select()
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));

export const countUnusedRecoveryCodes = async (db: Database, userId: string): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
  return row?.total ?? 0;
};

export const consumeRecoveryCode = async (
  db: Database,
  id: string,
  usedAt: Date,
): Promise<boolean> => {
  const consumed = await db
    .update(recoveryCodes)
    .set({ usedAt })
    .where(and(eq(recoveryCodes.id, id), isNull(recoveryCodes.usedAt)))
    .returning({ id: recoveryCodes.id });
  return consumed.length > 0;
};

export const deleteRecoveryCodes = async (db: Database, userId: string): Promise<void> => {
  await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
};

export const updatePasswordHash = async (
  db: Database,
  userId: string,
  passwordHash: string,
  updatedAt: Date,
): Promise<void> => {
  await db.update(users).set({ passwordHash, updatedAt }).where(eq(users.id, userId));
};
