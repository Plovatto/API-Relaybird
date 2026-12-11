import { and, asc, eq, gt, inArray, isNull, lte, ne, type SQL } from 'drizzle-orm';
import { SESSION_IDLE_TTL_MS } from '../../config/session.js';
import type { Database } from '../../database/client.js';
import { sessions, users, type NewSession } from '../../database/schema/index.js';

export const insertSession = async (db: Database, session: NewSession): Promise<void> => {
  await db.insert(sessions).values(session);
};

export const listActiveSessionsByRecency = (
  db: Database,
  userId: string,
  now: Date,
  idleTtlMs: number = SESSION_IDLE_TTL_MS,
) =>
  db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      ip: sessions.ip,
      createdAt: sessions.createdAt,
      lastUsedAt: sessions.lastUsedAt,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        gt(sessions.lastUsedAt, new Date(now.getTime() - idleTtlMs)),
      ),
    )
    .orderBy(asc(sessions.lastUsedAt));

export const revokeSessions = async (db: Database, ids: string[], now: Date): Promise<void> => {
  await db.update(sessions).set({ revokedAt: now }).where(inArray(sessions.id, ids));
};

export const revokeUserSession = async (
  db: Database,
  userId: string,
  id: string,
  now: Date,
): Promise<boolean> => {
  const revoked = await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return revoked.length > 0;
};

const revokeSessionsWhere = async (
  db: Database,
  condition: SQL | undefined,
  now: Date,
): Promise<string[]> => {
  const revoked = await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(condition)
    .returning({ id: sessions.id });
  return revoked.map((row) => row.id);
};

export const revokeOtherUserSessions = (
  db: Database,
  userId: string,
  keepId: string,
  now: Date,
): Promise<string[]> =>
  revokeSessionsWhere(
    db,
    and(eq(sessions.userId, userId), ne(sessions.id, keepId), isNull(sessions.revokedAt)),
    now,
  );

export const revokeAllUserSessions = (db: Database, userId: string, now: Date): Promise<string[]> =>
  revokeSessionsWhere(db, and(eq(sessions.userId, userId), isNull(sessions.revokedAt)), now);

export const findSessionByTokenHash = async (db: Database, tokenHash: string) => {
  const [row] = await db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      userDeletedAt: users.deletedAt,
      isDemo: users.isDemo,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);
  return row;
};

export const findUserIsDemo = async (db: Database, userId: string): Promise<boolean> => {
  const [row] = await db
    .select({ isDemo: users.isDemo })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.isDemo ?? false;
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
