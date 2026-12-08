import { and, count, eq, gt, lt, max, min } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { loginFailures, type NewLoginFailure } from '../../database/schema/index.js';

export const insertLoginFailure = async (db: Database, failure: NewLoginFailure): Promise<void> => {
  await db.insert(loginFailures).values(failure);
};

export const deleteLoginFailuresBefore = async (db: Database, before: Date): Promise<void> => {
  await db.delete(loginFailures).where(lt(loginFailures.createdAt, before));
};

export const summarizeEmailFailures = async (db: Database, email: string, since: Date) => {
  const [row] = await db
    .select({ total: count(), latest: max(loginFailures.createdAt) })
    .from(loginFailures)
    .where(and(eq(loginFailures.email, email), gt(loginFailures.createdAt, since)));
  return { total: row?.total ?? 0, latest: row?.latest ?? null };
};

export const summarizeIpFailures = async (db: Database, ip: string, since: Date) => {
  const [row] = await db
    .select({ total: count(), oldest: min(loginFailures.createdAt) })
    .from(loginFailures)
    .where(and(eq(loginFailures.ip, ip), gt(loginFailures.createdAt, since)));
  return { total: row?.total ?? 0, oldest: row?.oldest ?? null };
};
