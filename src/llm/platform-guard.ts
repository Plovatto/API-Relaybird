import { eq, sql } from 'drizzle-orm';
import type { Database } from '../database/client.js';
import { platformUsage } from '../database/schema/platform-usage.js';

const DAY_LENGTH = 10;

export type PlatformColumn = 'llmCalls' | 'embedCalls';

export const utcDay = (now: Date): string => now.toISOString().slice(0, DAY_LENGTH);

const valueOf = <T>(column: PlatformColumn, value: T) =>
  column === 'llmCalls' ? { llmCalls: value } : { embedCalls: value };

export const nextUtcMidnight = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

export const reservePlatformCalls = async (
  db: Database,
  column: PlatformColumn,
  count: number,
  now: Date,
  limit: number,
): Promise<boolean> => {
  if (count > limit) {
    return false;
  }
  const target = platformUsage[column];
  const rows = await db
    .insert(platformUsage)
    .values({ day: utcDay(now), ...valueOf(column, count) })
    .onConflictDoUpdate({
      target: platformUsage.day,
      set: valueOf(column, sql`${target} + ${count}`),
      setWhere: sql`${target} + ${count} <= ${limit}`,
    })
    .returning({ used: target });
  return rows.length > 0;
};

export const reserveLlmCall = (db: Database, now: Date, limit: number): Promise<boolean> =>
  reservePlatformCalls(db, 'llmCalls', 1, now, limit);

export const hasLlmCapacity = async (db: Database, now: Date, limit: number): Promise<boolean> => {
  const [row] = await db
    .select({ used: platformUsage.llmCalls })
    .from(platformUsage)
    .where(eq(platformUsage.day, utcDay(now)));
  return (row?.used ?? 0) < limit;
};
