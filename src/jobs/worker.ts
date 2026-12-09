import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { JOB_QUEUE, type JobQueueConfig } from '../config/limits.js';
import type { Database } from '../database/client.js';
import { jobs, type Job } from '../database/schema/index.js';
import { computeBackoffMs, type RandomSource } from './backoff.js';
import { RetryLaterError, UnknownJobTypeError } from './errors.js';
import type { HandlerRegistry } from './registry.js';
import { onJobEnqueued } from './signal.js';

export interface Timers {
  set: (callback: () => void, delayMs: number) => () => void;
}

export const systemTimers: Timers = {
  set: (callback, delayMs) => {
    const handle = setTimeout(callback, delayMs);
    return () => {
      clearTimeout(handle);
    };
  },
};

export interface WorkerOptions {
  db: Database;
  registry: HandlerRegistry;
  logger: Logger;
  id?: string;
  config?: JobQueueConfig;
  now?: () => Date;
  random?: RandomSource;
  timers?: Timers;
}

type Outcome =
  | { kind: 'done' }
  | { kind: 'retry-later'; delayMs: number }
  | { kind: 'fatal'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'expired' };

const LEASE_EXPIRED_ERROR = 'lease expired';

const MAX_ERROR_LENGTH = 2_000;

const errorMessage = (error: unknown): string =>
  (error instanceof Error ? error.message : 'unknown error').slice(0, MAX_ERROR_LENGTH);

export class Worker {
  readonly id: string;
  private readonly db: Database;
  private readonly registry: HandlerRegistry;
  private readonly logger: Logger;
  private readonly config: JobQueueConfig;
  private readonly now: () => Date;
  private readonly random: RandomSource;
  private readonly timers: Timers;
  private running = false;
  private nextIdleDelayMs: number;
  private cancelTimer: (() => void) | undefined;
  private unsubscribe: (() => void) | undefined;
  private inFlight: Promise<void> | undefined;

  constructor({
    db,
    registry,
    logger,
    id = `worker-${randomUUID()}`,
    config = JOB_QUEUE,
    now = () => new Date(),
    random = Math.random,
    timers = systemTimers,
  }: WorkerOptions) {
    this.id = id;
    this.db = db;
    this.registry = registry;
    this.logger = logger;
    this.config = config;
    this.now = now;
    this.random = random;
    this.timers = timers;
    this.nextIdleDelayMs = config.pollActiveMs;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.unsubscribe = onJobEnqueued(() => {
      this.notify();
    });
    this.schedule(0);
  }

  notify(): void {
    if (!this.running) {
      return;
    }
    this.nextIdleDelayMs = this.config.pollActiveMs;
    if (this.inFlight === undefined) {
      this.schedule(0);
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    const current = this.inFlight;
    if (current === undefined) {
      return;
    }
    const finished = await new Promise<boolean>((resolve) => {
      const cancel = this.timers.set(() => {
        resolve(false);
      }, this.config.stopTimeoutMs);
      void current.then(() => {
        cancel();
        resolve(true);
      });
    });
    if (!finished) {
      this.logger.warn({ workerId: this.id }, 'worker stopped before the current job finished');
    }
  }

  async runOnce(): Promise<boolean> {
    const job = await this.claim();
    if (job === undefined) {
      return false;
    }
    const attempt = job.attempts + 1;
    const startedAt = Date.now();
    const outcome: Outcome =
      job.attempts >= job.maxAttempts ? { kind: 'expired' } : await this.execute(job, attempt);
    await this.settle(job, outcome);
    this.logOutcome(job, attempt, Date.now() - startedAt, outcome);
    return true;
  }

  private schedule(delayMs: number): void {
    this.cancelTimer?.();
    this.cancelTimer = this.timers.set(() => {
      this.cancelTimer = undefined;
      this.inFlight = this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    let processed = false;
    try {
      processed = await this.runOnce();
    } catch (error) {
      this.logger.error(
        { workerId: this.id, errorName: error instanceof Error ? error.name : 'UnknownError' },
        'job polling failed',
      );
    }
    this.inFlight = undefined;
    if (!this.running) {
      return;
    }
    if (processed) {
      this.nextIdleDelayMs = this.config.pollActiveMs;
      this.schedule(this.config.pollActiveMs);
      return;
    }
    const delay = this.nextIdleDelayMs;
    this.nextIdleDelayMs = Math.min(delay * 2, this.config.pollMaxMs);
    this.schedule(delay);
  }

  private async claim(): Promise<Job | undefined> {
    const now = this.now();
    const leaseCutoff = new Date(now.getTime() - this.config.leaseMs);
    const candidate = this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        or(
          and(eq(jobs.status, 'queued'), lte(jobs.runAt, now)),
          and(eq(jobs.status, 'running'), lt(jobs.lockedAt, leaseCutoff)),
        ),
      )
      .orderBy(asc(jobs.runAt))
      .limit(1)
      .for('update', { skipLocked: true });
    const [claimed] = await this.db
      .update(jobs)
      .set({
        status: 'running',
        attempts: sql`case when ${jobs.status} = 'running' then ${jobs.attempts} + 1 else ${jobs.attempts} end`,
        lockedAt: now,
        lockedBy: this.id,
        updatedAt: now,
      })
      .where(inArray(jobs.id, candidate))
      .returning();
    return claimed;
  }

  private async execute(job: Job, attempt: number): Promise<Outcome> {
    try {
      const handler = this.registry.get(job.type);
      if (handler === undefined) {
        throw new UnknownJobTypeError(job.type);
      }
      await handler({
        id: job.id,
        type: job.type,
        payload: job.payload,
        attempt,
        maxAttempts: job.maxAttempts,
        isFinalAttempt: attempt >= job.maxAttempts,
        extendLease: () => this.extendLease(job.id),
      });
      return { kind: 'done' };
    } catch (error) {
      if (error instanceof RetryLaterError) {
        return { kind: 'retry-later', delayMs: error.delayMs };
      }
      if (error instanceof UnknownJobTypeError) {
        return { kind: 'fatal', message: error.message };
      }
      return { kind: 'error', message: errorMessage(error) };
    }
  }

  private async extendLease(jobId: string): Promise<boolean> {
    const renewed = await this.db
      .update(jobs)
      .set({ lockedAt: this.now() })
      .where(and(eq(jobs.id, jobId), eq(jobs.status, 'running'), eq(jobs.lockedBy, this.id)))
      .returning({ id: jobs.id });
    return renewed.length > 0;
  }

  private retryDelayMs(job: Job, attempts: number): number {
    const scheduled = this.registry.retryDelaysMs(job.type)?.[attempts - 1];
    return scheduled ?? computeBackoffMs(attempts, this.random, this.config);
  }

  private async settle(job: Job, outcome: Outcome): Promise<void> {
    const now = this.now();
    const release = { lockedAt: null, lockedBy: null, updatedAt: now };
    const owned = and(eq(jobs.id, job.id), eq(jobs.lockedBy, this.id));
    if (outcome.kind === 'done') {
      await this.db
        .update(jobs)
        .set({ ...release, status: 'done' })
        .where(owned);
      return;
    }
    if (outcome.kind === 'retry-later') {
      const runAt = new Date(now.getTime() + outcome.delayMs);
      await this.db
        .update(jobs)
        .set({ ...release, status: 'queued', runAt })
        .where(owned);
      return;
    }
    if (outcome.kind === 'expired') {
      await this.db
        .update(jobs)
        .set({ ...release, status: 'failed', lastError: LEASE_EXPIRED_ERROR })
        .where(owned);
      return;
    }
    const attempts = job.attempts + 1;
    const exhausted = outcome.kind === 'fatal' || attempts >= job.maxAttempts;
    const backoffMs = this.retryDelayMs(job, attempts);
    await this.db
      .update(jobs)
      .set({
        ...release,
        attempts,
        lastError: outcome.message,
        status: exhausted ? 'failed' : 'queued',
        runAt: exhausted ? job.runAt : new Date(now.getTime() + backoffMs),
      })
      .where(owned);
  }

  private logOutcome(job: Job, attempt: number, durationMs: number, outcome: Outcome): void {
    const fields = { jobId: job.id, type: job.type, attempt, durationMs, workerId: this.id };
    if (outcome.kind === 'done') {
      this.logger.info(fields, 'job done');
    } else if (outcome.kind === 'retry-later') {
      this.logger.info({ ...fields, delayMs: outcome.delayMs }, 'job rescheduled');
    } else {
      this.logger.warn({ ...fields, outcome: outcome.kind }, 'job failed');
    }
  }
}
