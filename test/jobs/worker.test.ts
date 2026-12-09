import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOB_QUEUE } from '../../src/config/limits.js';
import { createLogger } from '../../src/config/logger.js';
import { jobs } from '../../src/database/schema/index.js';
import { enqueue } from '../../src/jobs/enqueue.js';
import { RetryLaterError } from '../../src/jobs/errors.js';
import { HandlerRegistry, type JobContext } from '../../src/jobs/registry.js';
import { Worker, type WorkerOptions } from '../../src/jobs/worker.js';
import { createFakeTimers } from '../helpers/fake-timers.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const uuidV7Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const startOfTime = new Date('2030-01-01T00:00:00.000Z');

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let clock = startOfTime;
let registry = new HandlerRegistry();
let fakeTimers = createFakeTimers();

const silentLogger = createLogger({ level: 'silent' });

const buildWorker = (overrides: Partial<WorkerOptions> = {}) =>
  new Worker({
    db: testDb.db,
    registry,
    logger: silentLogger,
    now: () => clock,
    random: () => 0.5,
    timers: fakeTimers.timers,
    ...overrides,
  });

const getJob = async (id: string) => {
  const [row] = await testDb.db.select().from(jobs).where(eq(jobs.id, id));
  if (!row) {
    throw new Error('job not found');
  }
  return row;
};

const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

describe('job worker on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  beforeAll(async () => {
    testDb = await createTestDb();
  }, PGLITE_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.db.delete(jobs);
    clock = startOfTime;
    registry = new HandlerRegistry();
    fakeTimers = createFakeTimers();
  });

  it('RNF-10 stores an enqueued job as queued with a uuid v7 id and the default limits', async () => {
    const id = await enqueue(testDb.db, { type: 'noop', payload: { a: 1 } });

    expect(id).toMatch(uuidV7Pattern);
    expect(await getJob(id)).toMatchObject({
      type: 'noop',
      payload: { a: 1 },
      status: 'queued',
      attempts: 0,
      maxAttempts: 5,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
    });
  });

  it('RNF-10 runs a due job with its payload and marks it done', async () => {
    const received: JobContext[] = [];
    registry.register('noop', (job) => {
      received.push(job);
      return Promise.resolve();
    });
    const id = await enqueue(testDb.db, { type: 'noop', payload: { a: 1 }, runAt: startOfTime });

    const processed = await buildWorker({ id: 'w1' }).runOnce();

    expect(processed).toBe(true);
    expect(received).toMatchObject([{ id, type: 'noop', payload: { a: 1 }, attempt: 1 }]);
    expect(await getJob(id)).toMatchObject({ status: 'done', lockedAt: null, lockedBy: null });
  });

  it('RNF-10 reports an empty queue and skips jobs scheduled in the future', async () => {
    registry.register('noop', () => Promise.resolve());
    const id = await enqueue(testDb.db, {
      type: 'noop',
      payload: {},
      runAt: new Date(startOfTime.getTime() + 60_000),
    });
    const worker = buildWorker();

    expect(await worker.runOnce()).toBe(false);
    expect((await getJob(id)).status).toBe('queued');

    advance(60_000);

    expect(await worker.runOnce()).toBe(true);
  });

  it('RNF-10 requeues a failing job with the error message and the backoff delay', async () => {
    registry.register('boom', () => Promise.reject(new Error('upstream exploded')));
    const id = await enqueue(testDb.db, { type: 'boom', payload: {}, runAt: startOfTime });

    await buildWorker().runOnce();

    const job = await getJob(id);
    expect(job.status).toBe('queued');
    expect(job.attempts).toBe(1);
    expect(job.lastError).toBe('upstream exploded');
    expect(job.runAt.getTime()).toBe(startOfTime.getTime() + 30_000);
    expect(job.lockedBy).toBeNull();
  });

  it('RNF-10 ends a failing job as failed after max attempts', async () => {
    registry.register('boom', () => Promise.reject(new Error('still broken')));
    const id = await enqueue(testDb.db, {
      type: 'boom',
      payload: {},
      runAt: startOfTime,
      maxAttempts: 2,
    });
    const worker = buildWorker();

    await worker.runOnce();
    expect((await getJob(id)).status).toBe('queued');

    advance(60_000);
    await worker.runOnce();

    expect(await getJob(id)).toMatchObject({
      status: 'failed',
      attempts: 2,
      lastError: 'still broken',
    });
    advance(3_600_000);
    expect(await worker.runOnce()).toBe(false);
  });

  it('RNF-10 reschedules on RetryLaterError without spending an attempt', async () => {
    registry.register('limited', () => Promise.reject(new RetryLaterError(90_000)));
    const id = await enqueue(testDb.db, { type: 'limited', payload: {}, runAt: startOfTime });

    await buildWorker().runOnce();

    const job = await getJob(id);
    expect(job.status).toBe('queued');
    expect(job.attempts).toBe(0);
    expect(job.runAt.getTime()).toBe(startOfTime.getTime() + 90_000);
    expect(job.lockedBy).toBeNull();
  });

  it('RNF-10 fails a job of an unknown type with a clear error', async () => {
    const id = await enqueue(testDb.db, { type: 'mystery', payload: {}, runAt: startOfTime });

    await buildWorker().runOnce();

    expect(await getJob(id)).toMatchObject({
      status: 'failed',
      attempts: 1,
      lastError: 'no handler registered for job type "mystery"',
    });
  });

  it('RNF-10 recovers a running job whose lease expired and leaves a fresh one alone', async () => {
    registry.register('noop', () => Promise.resolve());
    const stale = await enqueue(testDb.db, { type: 'noop', payload: {}, runAt: startOfTime });
    const fresh = await enqueue(testDb.db, { type: 'noop', payload: {}, runAt: startOfTime });
    await testDb.db
      .update(jobs)
      .set({
        status: 'running',
        lockedBy: 'dead-worker',
        lockedAt: new Date(startOfTime.getTime() - 11 * 60_000),
      })
      .where(eq(jobs.id, stale));
    await testDb.db
      .update(jobs)
      .set({
        status: 'running',
        lockedBy: 'live-worker',
        lockedAt: new Date(startOfTime.getTime() - 60_000),
      })
      .where(eq(jobs.id, fresh));
    const worker = buildWorker();

    expect(await worker.runOnce()).toBe(true);
    expect(await worker.runOnce()).toBe(false);

    expect(await getJob(stale)).toMatchObject({ status: 'done', attempts: 1 });
    expect(await getJob(fresh)).toMatchObject({ status: 'running', lockedBy: 'live-worker' });
  });

  it('RNF-10 fails a recovered job whose lease expired on its last attempt without running it', async () => {
    const handler = vi.fn(() => Promise.resolve());
    registry.register('poison', handler);
    const id = await enqueue(testDb.db, {
      type: 'poison',
      payload: {},
      runAt: startOfTime,
      maxAttempts: 2,
    });
    await testDb.db
      .update(jobs)
      .set({
        status: 'running',
        attempts: 1,
        lockedBy: 'dead-worker',
        lockedAt: new Date(startOfTime.getTime() - 11 * 60_000),
      })
      .where(eq(jobs.id, id));

    expect(await buildWorker().runOnce()).toBe(true);

    expect(handler).not.toHaveBeenCalled();
    expect(await getJob(id)).toMatchObject({
      status: 'failed',
      attempts: 2,
      lastError: 'lease expired',
      lockedBy: null,
    });
  });

  it('RNF-10 logs job id, type, attempt and duration but never the payload', async () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'info',
      destination: {
        write: (line: string) => {
          lines.push(line);
        },
      },
    });
    registry.register('noop', () => Promise.resolve());
    const id = await enqueue(testDb.db, {
      type: 'noop',
      payload: { note: 'confidential-content' },
      runAt: startOfTime,
    });

    await buildWorker({ logger }).runOnce();

    const output = lines.join('');
    expect(output).toContain(id);
    expect(output).toContain('"type":"noop"');
    expect(output).toContain('"attempt":1');
    expect(output).toContain('"durationMs"');
    expect(output).not.toContain('confidential-content');
  });

  it('RNF-10 grows the idle polling delay up to the cap and resets it on notify', async () => {
    const worker = buildWorker({
      config: { ...JOB_QUEUE, pollActiveMs: 1_000, pollMaxMs: 5_000 },
    });
    worker.start();
    const delays: number[] = [];

    for (let round = 0; round < 5; round += 1) {
      expect(fakeTimers.fire()).toBe(round === 0 ? 0 : delays[round - 1]);
      await vi.waitFor(() => {
        expect(fakeTimers.active()).toHaveLength(1);
      });
      delays.push(fakeTimers.active()[0]?.delayMs ?? -1);
    }

    expect(delays).toEqual([1_000, 2_000, 4_000, 5_000, 5_000]);

    worker.notify();
    expect(fakeTimers.active().map((entry) => entry.delayMs)).toEqual([0]);
    fakeTimers.fire();
    await vi.waitFor(() => {
      expect(fakeTimers.active()).toHaveLength(1);
    });
    expect(fakeTimers.active()[0]?.delayMs).toBe(1_000);

    await worker.stop();
  });

  it('RNF-10 wakes the worker immediately when a job is enqueued in the same process', async () => {
    registry.register('noop', () => Promise.resolve());
    const worker = buildWorker();
    worker.start();
    fakeTimers.fire();
    await vi.waitFor(() => {
      expect(fakeTimers.active().map((entry) => entry.delayMs)).toEqual([1_000]);
    });

    const id = await enqueue(testDb.db, { type: 'noop', payload: {}, runAt: startOfTime });

    expect(fakeTimers.active().map((entry) => entry.delayMs)).toEqual([0]);
    fakeTimers.fire();
    await vi.waitFor(async () => {
      expect((await getJob(id)).status).toBe('done');
    });
    await vi.waitFor(() => {
      expect(fakeTimers.active().map((entry) => entry.delayMs)).toEqual([1_000]);
    });

    await worker.stop();
  });

  it('RNF-10 stop waits for the current job and claims nothing new', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = vi.fn();
    registry.register('slow', async () => {
      started();
      await gate;
    });
    registry.register('noop', () => Promise.resolve());
    const slow = await enqueue(testDb.db, {
      type: 'slow',
      payload: {},
      runAt: new Date(startOfTime.getTime() - 1_000),
    });
    const next = await enqueue(testDb.db, { type: 'noop', payload: {}, runAt: startOfTime });
    const worker = buildWorker();
    worker.start();
    fakeTimers.fire();
    await vi.waitFor(() => {
      expect(started).toHaveBeenCalledTimes(1);
    });

    let stopped = false;
    const stopping = worker.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);

    release();
    await stopping;

    expect((await getJob(slow)).status).toBe('done');
    expect((await getJob(next)).status).toBe('queued');
    expect(fakeTimers.active()).toHaveLength(0);
  });

  it('RNF-10 stop gives up after the timeout and leaves the job to lease recovery', async () => {
    const gate = new Promise<void>(() => undefined);
    registry.register('stuck', () => gate);
    const id = await enqueue(testDb.db, { type: 'stuck', payload: {}, runAt: startOfTime });
    const worker = buildWorker({ id: 'w-stuck' });
    worker.start();
    fakeTimers.fire();
    await vi.waitFor(async () => {
      expect((await getJob(id)).status).toBe('running');
    });

    const stopping = worker.stop();
    expect(fakeTimers.active().map((entry) => entry.delayMs)).toEqual([25_000]);
    fakeTimers.fire();
    await stopping;

    expect(await getJob(id)).toMatchObject({ status: 'running', lockedBy: 'w-stuck' });
  });

  describe('retry schedules and lease renewal', () => {
    const schedule = [30_000, 120_000, 600_000];

    const enqueueFailing = (type: string) =>
      enqueue(testDb.db, { type, payload: {}, runAt: startOfTime, maxAttempts: 4 });

    it('RF-DOC-08 a job type with a schedule retries after 30 s, 2 min and 10 min', async () => {
      registry.register('scheduled', () => Promise.reject(new Error('down')), {
        retryDelaysMs: schedule,
      });
      const id = await enqueueFailing('scheduled');
      const worker = buildWorker();

      for (const delayMs of schedule) {
        const before = clock.getTime();
        await worker.runOnce();
        const job = await getJob(id);
        expect(job.status).toBe('queued');
        expect(job.runAt.getTime()).toBe(before + delayMs);
        advance(delayMs);
      }
      await worker.runOnce();

      expect(await getJob(id)).toMatchObject({ status: 'failed', attempts: 4 });
    });

    it('RF-DOC-08 a scheduled job fails after the 4th attempt and is not claimed again', async () => {
      const handler = vi.fn(() => Promise.reject(new Error('down')));
      registry.register('scheduled', handler, { retryDelaysMs: schedule });
      await enqueueFailing('scheduled');
      const worker = buildWorker();

      for (const delayMs of [...schedule, 0]) {
        await worker.runOnce();
        advance(delayMs);
      }
      advance(3_600_000);

      expect(await worker.runOnce()).toBe(false);
      expect(handler).toHaveBeenCalledTimes(4);
    });

    it('RF-DOC-08 isFinalAttempt is true only on the last attempt', async () => {
      const seen: { attempt: number; maxAttempts: number; isFinalAttempt: boolean }[] = [];
      registry.register(
        'scheduled',
        (job) => {
          seen.push({
            attempt: job.attempt,
            maxAttempts: job.maxAttempts,
            isFinalAttempt: job.isFinalAttempt,
          });
          return Promise.reject(new Error('down'));
        },
        { retryDelaysMs: schedule },
      );
      await enqueueFailing('scheduled');
      const worker = buildWorker();

      for (const delayMs of [...schedule, 0]) {
        await worker.runOnce();
        advance(delayMs);
      }

      expect(seen).toEqual([
        { attempt: 1, maxAttempts: 4, isFinalAttempt: false },
        { attempt: 2, maxAttempts: 4, isFinalAttempt: false },
        { attempt: 3, maxAttempts: 4, isFinalAttempt: false },
        { attempt: 4, maxAttempts: 4, isFinalAttempt: true },
      ]);
    });

    it('RF-DOC-08 RetryLaterError still spends no attempt with a schedule', async () => {
      registry.register('scheduled', () => Promise.reject(new RetryLaterError(90_000)), {
        retryDelaysMs: schedule,
      });
      const id = await enqueueFailing('scheduled');

      await buildWorker().runOnce();

      const job = await getJob(id);
      expect(job.attempts).toBe(0);
      expect(job.status).toBe('queued');
      expect(job.runAt.getTime()).toBe(startOfTime.getTime() + 90_000);
    });

    it('RF-DOC-08 a type without a schedule keeps the 30 s times 2^(n-1) backoff', async () => {
      registry.register('plain', () => Promise.reject(new Error('down')));
      const id = await enqueueFailing('plain');
      const worker = buildWorker();

      await worker.runOnce();
      expect((await getJob(id)).runAt.getTime()).toBe(startOfTime.getTime() + 30_000);
      advance(30_000);
      const before = clock.getTime();
      await worker.runOnce();

      expect((await getJob(id)).runAt.getTime()).toBe(before + 60_000);
    });

    it('RF-DOC-08 registering the same type twice still throws', () => {
      registry.register('scheduled', () => Promise.resolve(), { retryDelaysMs: schedule });

      expect(() => registry.register('scheduled', () => Promise.resolve())).toThrow(
        'a handler is already registered for job type "scheduled"',
      );
    });

    it('RNF-10 extendLease keeps another worker from recovering a long job', async () => {
      let renewed: boolean | undefined;
      let rival: boolean | undefined;
      registry.register('long', async (job) => {
        advance(JOB_QUEUE.leaseMs - 1_000);
        renewed = await job.extendLease();
        advance(2_000);
        rival = await buildWorker({ id: 'w2' }).runOnce();
      });
      const id = await enqueue(testDb.db, { type: 'long', payload: {}, runAt: startOfTime });

      await buildWorker({ id: 'w1' }).runOnce();

      expect(renewed).toBe(true);
      expect(rival).toBe(false);
      expect(await getJob(id)).toMatchObject({ status: 'done', attempts: 0 });
    });

    it('RNF-10 extendLease returns false after the lease was taken over', async () => {
      let renewed: boolean | undefined;
      registry.register('long', async (job) => {
        await testDb.db.update(jobs).set({ lockedBy: 'w2' }).where(eq(jobs.id, job.id));
        renewed = await job.extendLease();
      });
      await enqueue(testDb.db, { type: 'long', payload: {}, runAt: startOfTime });

      await buildWorker({ id: 'w1' }).runOnce();

      expect(renewed).toBe(false);
    });
  });
});
