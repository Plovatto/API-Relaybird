import { eq, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { jobs } from '../../database/schema/jobs.js';
import { platformUsage } from '../../database/schema/platform-usage.js';

export interface JobTypeStats {
  type: string;
  queued: number;
  running: number;
  doneRecent: number;
  failedRecent: number;
  oldestQueuedEpochSeconds: number | null;
}

export interface PlatformUsageRow {
  llmCalls: number;
  embedCalls: number;
}

const toNullableNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

export const createMetricsRepository = (db: Database) => ({
  jobStatsByType: (since: Date): Promise<JobTypeStats[]> =>
    db
      .select({
        type: jobs.type,
        queued: sql`count(*) filter (where ${jobs.status} = 'queued')`.mapWith(Number),
        running: sql`count(*) filter (where ${jobs.status} = 'running')`.mapWith(Number),
        doneRecent:
          sql`count(*) filter (where ${jobs.status} = 'done' and ${jobs.updatedAt} >= ${since.toISOString()})`.mapWith(
            Number,
          ),
        failedRecent:
          sql`count(*) filter (where ${jobs.status} = 'failed' and ${jobs.updatedAt} >= ${since.toISOString()})`.mapWith(
            Number,
          ),
        oldestQueuedEpochSeconds:
          sql`extract(epoch from min(${jobs.createdAt}) filter (where ${jobs.status} = 'queued'))`.mapWith(
            toNullableNumber,
          ),
      })
      .from(jobs)
      .where(
        or(
          sql`${jobs.status} in ('queued', 'running')`,
          sql`${jobs.status} in ('done', 'failed') and ${jobs.updatedAt} >= ${since.toISOString()}`,
        ),
      )
      .groupBy(jobs.type),
  platformUsageOn: async (day: string): Promise<PlatformUsageRow> => {
    const [row] = await db
      .select({ llmCalls: platformUsage.llmCalls, embedCalls: platformUsage.embedCalls })
      .from(platformUsage)
      .where(eq(platformUsage.day, day));
    return row ?? { llmCalls: 0, embedCalls: 0 };
  },
});

export type MetricsRepository = ReturnType<typeof createMetricsRepository>;
