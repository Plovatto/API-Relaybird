import { sql } from 'drizzle-orm';
import type { Database } from '../database/client.js';
import { platformUsage } from '../database/schema/platform-usage.js';

const DAY_LENGTH = 10;

const utcDay = (now: Date): string => now.toISOString().slice(0, DAY_LENGTH);

export const nextUtcMidnight = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

export const reserveEmbedCalls = async (
  db: Database,
  count: number,
  now: Date,
  limit: number,
): Promise<boolean> => {
  if (count > limit) {
    return false;
  }
  const rows = await db
    .insert(platformUsage)
    .values({ day: utcDay(now), embedCalls: count })
    .onConflictDoUpdate({
      target: platformUsage.day,
      set: { embedCalls: sql`${platformUsage.embedCalls} + ${count}` },
      setWhere: sql`${platformUsage.embedCalls} + ${count} <= ${limit}`,
    })
    .returning({ embedCalls: platformUsage.embedCalls });
  return rows.length > 0;
};
