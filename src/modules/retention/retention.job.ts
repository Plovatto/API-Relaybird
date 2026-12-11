import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  RETENTION_JOB,
  RETENTION_JOB_MAX_ATTEMPTS,
  RETENTION_SCHEDULE,
  type RetentionMode,
} from '../../config/retention.js';
import type { Database } from '../../database/client.js';
import { jobs, type JobStatus } from '../../database/schema/index.js';
import { enqueue, type JobHandler } from '../../jobs/index.js';
import type { Clock } from '../../lib/clock.js';
import { nextLocalTime } from '../../lib/zoned-time.js';
import { createRetentionRunner, type RetentionRunnerDeps } from './retention-runner.js';

const SCHEDULE_LOCK_NAME = 'relaybird:retention:schedule';

const scheduleRetentionJob = (
  db: Database,
  clock: Clock,
  blockingStatuses: readonly JobStatus[],
): Promise<boolean> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${SCHEDULE_LOCK_NAME}))`);
    const [pending] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.type, RETENTION_JOB), inArray(jobs.status, [...blockingStatuses])))
      .limit(1);
    if (pending !== undefined) {
      return false;
    }
    await enqueue(tx, {
      type: RETENTION_JOB,
      payload: {},
      runAt: nextLocalTime(clock(), RETENTION_SCHEDULE),
      maxAttempts: RETENTION_JOB_MAX_ATTEMPTS,
    });
    return true;
  });

export const ensureRetentionJob = (db: Database, clock: Clock): Promise<boolean> =>
  scheduleRetentionJob(db, clock, ['queued', 'running']);

interface RetentionHandlerDeps extends Omit<RetentionRunnerDeps, 'mode'> {
  mode: RetentionMode;
}

export const createRetentionHandler = ({ mode, ...deps }: RetentionHandlerDeps): JobHandler => {
  if (mode === 'off') {
    return () => Promise.resolve();
  }
  const runner = createRetentionRunner({ ...deps, mode });
  return async () => {
    await scheduleRetentionJob(deps.db, deps.clock, ['queued']);
    await runner.run();
  };
};
