import { and, asc, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { sessions, users, type NewSession } from '../../database/schema/index.js';

export const insertSession = async (db: Database, session: NewSession): Promise<void> => {
  await db.insert(sessions).values(session);
};

export const listActiveSessionsByRecency = (db: Database, userId: string, now: Date) =>
  db
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)),
    )
    .orderBy(asc(sessions.lastUsedAt));

export const revokeSessions = async (db: Database, ids: string[], now: Date): Promise<void> => {
  await db.update(sessions).set({ revokedAt: now }).where(inArray(sessions.id, ids));
};

export const findSessionByTokenHash = async (db: Database, tokenHash: string) => {
  const [row] = await db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      userDeletedAt: users.deletedAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);
  return row;
};

export const touchSession = async (
  db: Database,
  id: string,
  now: Date,
  staleBefore: Date,
): Promise<void> => {
  await db
    .update(sessions)
    .set({ lastUsedAt: now })
    .where(and(eq(sessions.id, id), lte(sessions.lastUsedAt, staleBefore)));
};
