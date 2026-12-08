import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/config/logger.js';
import type { Database } from '../src/database/client.js';
import { jobs } from '../src/database/schema/index.js';
import { enqueue } from '../src/jobs/enqueue.js';
import { HandlerRegistry } from '../src/jobs/registry.js';
import { Worker, type WorkerOptions } from '../src/jobs/worker.js';
import { createPgTestDb } from './helpers/pg-test-db.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createPgTestDb();
  closers.push(testDb.close);
  return testDb;
};

const buildWorker = (
  db: Database,
  registry: HandlerRegistry,
  overrides: Partial<WorkerOptions> = {},
) => new Worker({ db, registry, logger: createLogger({ level: 'silent' }), ...overrides });

const drain = async (worker: Worker): Promise<void> => {
  let processed = true;
  while (processed) {
    processed = await worker.runOnce();
  }
};

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const getJob = async (db: Database, id: string) => {
  const [row] = await db.select().from(jobs).where(eq(jobs.id, id));
  if (!row) {
    throw new Error('job not found');
  }
  return row;
};

describe('job queue on real Postgres', () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RNF-10 two workers never take the same job', async () => {
    const { db, connect } = await openDb();
    const handled: string[] = [];
    const registry = new HandlerRegistry().register('noop', async (job) => {
      handled.push(job.id);
      await pause(5);
    });
    const ids = await Promise.all(
      Array.from({ length: 20 }, (_, index) => enqueue(db, { type: 'noop', payload: { index } })),
    );
    const first = buildWorker(db, registry, { id: 'worker-a' });
    const second = buildWorker(connect(), registry, { id: 'worker-b' });

    await Promise.all([drain(first), drain(second)]);

    expect(handled).toHaveLength(ids.length);
    expect(new Set(handled)).toEqual(new Set(ids));
    const rows = await db.select().from(jobs);
    expect(rows.every((row) => row.status === 'done' && row.attempts === 0)).toBe(true);
  });

  it('RNF-10 queued jobs survive a restart', async () => {
    const { db, connect } = await openDb();
    const handled: string[] = [];
    const registry = new HandlerRegistry().register('noop', (job) => {
      handled.push(job.id);
      return Promise.resolve();
    });
    const ids = await Promise.all([
      enqueue(db, { type: 'noop', payload: {} }),
      enqueue(db, { type: 'noop', payload: {} }),
      enqueue(db, { type: 'noop', payload: {} }),
    ]);

    const restarted = buildWorker(connect(), registry);
    await drain(restarted);

    expect(new Set(handled)).toEqual(new Set(ids));
    expect((await getJob(db, ids[0])).status).toBe('done');
  });

  it('RNF-10 recovers a running job whose lease expired', async () => {
    const { db } = await openDb();
    const registry = new HandlerRegistry().register('noop', () => Promise.resolve());
    const id = await enqueue(db, { type: 'noop', payload: {} });
    await db
      .update(jobs)
      .set({
        status: 'running',
        lockedBy: 'crashed-worker',
        lockedAt: new Date(Date.now() - 11 * 60_000),
      })
      .where(eq(jobs.id, id));

    await drain(buildWorker(db, registry, { id: 'worker-recovery' }));

    expect(await getJob(db, id)).toMatchObject({ status: 'done', attempts: 1, lockedBy: null });
  });

  it('RNF-10 failed job ends failed after max attempts', async () => {
    const { db } = await openDb();
    const registry = new HandlerRegistry().register('boom', () =>
      Promise.reject(new Error('permanent failure')),
    );
    const id = await enqueue(db, { type: 'boom', payload: {}, maxAttempts: 3 });
    let clock = new Date();
    const worker = buildWorker(db, registry, { now: () => clock });

    for (let round = 0; round < 3; round += 1) {
      expect(await worker.runOnce()).toBe(true);
      clock = new Date(clock.getTime() + 2 * 3_600_000);
    }

    expect(await getJob(db, id)).toMatchObject({
      status: 'failed',
      attempts: 3,
      lastError: 'permanent failure',
    });
    expect(await worker.runOnce()).toBe(false);
  });
});
