import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import { RETENTION_JOB, RETENTION_JOB_MAX_ATTEMPTS } from '../../../src/config/retention.js';
import { jobs } from '../../../src/database/schema/index.js';
import {
  createRetentionHandler,
  ensureRetentionJob,
} from '../../../src/modules/retention/index.js';
import { buildJobContext } from '../../helpers/job-context.js';
import { createInProcessLock } from '../../helpers/retention-lock.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const NOW = new Date('2026-12-11T10:00:00.000Z');
const NEXT_RUN = '2026-12-12T06:00:00.000Z';

const silentLogger = createLogger({ level: 'silent' });

type Db = Awaited<ReturnType<typeof createTestDb>>['db'];

describe('retention job scheduling', () => {
  const holder: { db?: Db; close?: () => Promise<void> } = {};

  beforeAll(async () => {
    const testDb = await createTestDb();
    holder.db = testDb.db;
    holder.close = testDb.close;
  }, PGLITE_TIMEOUT_MS);

  afterAll(async () => {
    await holder.close?.();
  });

  const database = (): Db => {
    if (holder.db === undefined) {
      throw new Error('database is not open');
    }
    return holder.db;
  };

  beforeEach(async () => {
    await database().delete(jobs).where(eq(jobs.type, RETENTION_JOB));
  });

  const retentionJobs = () => database().select().from(jobs).where(eq(jobs.type, RETENTION_JOB));

  const handlerFor = (mode: 'off' | 'dry-run' | 'enforce') =>
    createRetentionHandler({
      db: database(),
      clock: () => NOW,
      logger: silentLogger,
      mode,
      lock: createInProcessLock(),
    });

  it('PRIV-05 startup queues one retention job for the next 03:00 in São Paulo with 3 attempts', async () => {
    expect(await ensureRetentionJob(database(), () => NOW)).toBe(true);

    const [job] = await retentionJobs();
    expect(job).toMatchObject({
      status: 'queued',
      maxAttempts: RETENTION_JOB_MAX_ATTEMPTS,
      runAt: new Date(NEXT_RUN),
    });
  });

  it('PRIV-05 startup never duplicates a job that is queued or running', async () => {
    await ensureRetentionJob(database(), () => NOW);
    expect(await ensureRetentionJob(database(), () => NOW)).toBe(false);

    await database().update(jobs).set({ status: 'running' }).where(eq(jobs.type, RETENTION_JOB));
    expect(await ensureRetentionJob(database(), () => NOW)).toBe(false);

    expect(await retentionJobs()).toHaveLength(1);
  });

  it('PRIV-05 startup queues a new job when the previous one finished', async () => {
    await ensureRetentionJob(database(), () => NOW);
    await database().update(jobs).set({ status: 'done' }).where(eq(jobs.type, RETENTION_JOB));

    expect(await ensureRetentionJob(database(), () => NOW)).toBe(true);

    expect(await retentionJobs()).toHaveLength(2);
  });

  it('PRIV-05 the job reschedules itself for the next 03:00 São Paulo', async () => {
    await handlerFor('dry-run')(buildJobContext(RETENTION_JOB, {}));

    const queued = await retentionJobs();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ status: 'queued', runAt: new Date(NEXT_RUN) });
  });

  it('PRIV-05 a rerun of the job does not queue a second next run', async () => {
    const handler = handlerFor('dry-run');

    await handler(buildJobContext(RETENTION_JOB, {}));
    await handler(buildJobContext(RETENTION_JOB, {}));

    expect(await retentionJobs()).toHaveLength(1);
  });

  it('PRIV-05 mode off schedules nothing', async () => {
    await handlerFor('off')(buildJobContext(RETENTION_JOB, {}));

    expect(await retentionJobs()).toEqual([]);
  });
});
