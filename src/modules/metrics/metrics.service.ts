import { METRICS_JOB_WINDOW_MS, METRICS_SNAPSHOT_TTL_MS } from '../../config/metrics.js';
import type { Clock } from '../../lib/clock.js';
import { utcDay } from '../../llm/platform-guard.js';
import type { RealtimeHub } from '../../sockets/index.js';
import type { HttpCounters } from './http-counters.js';
import type { MetricsResponse, RetentionSummary } from './metrics.model.js';
import type { JobTypeStats, MetricsRepository } from './metrics.repository.js';

export interface RetentionSummaryStore {
  get(): RetentionSummary | null;
  set(summary: RetentionSummary): void;
}

export const createRetentionSummaryStore = (): RetentionSummaryStore => {
  let summary: RetentionSummary | null = null;
  return {
    get: () => summary,
    set: (next) => {
      summary = next;
    },
  };
};

export interface MetricsServiceDeps {
  repository: MetricsRepository;
  clock: Clock;
  realtime: Pick<RealtimeHub, 'countSockets'>;
  counters: HttpCounters;
  retention: RetentionSummaryStore;
  limits: { llm: number; embed: number };
  readProcess?: () => { rssBytes: number; heapUsedBytes: number };
}

type DatabaseSnapshot = Pick<MetricsResponse, 'jobs' | 'ai'>;

const MS_PER_SECOND = 1000;

const readProcessMemory = () => {
  const usage = process.memoryUsage();
  return { rssBytes: usage.rss, heapUsedBytes: usage.heapUsed };
};

const sum = (rows: JobTypeStats[], pick: (row: JobTypeStats) => number): number =>
  rows.reduce((total, row) => total + pick(row), 0);

const oldestAgeSeconds = (rows: JobTypeStats[], now: Date): number | null => {
  const epochs = rows.flatMap((row) =>
    row.oldestQueuedEpochSeconds === null ? [] : [row.oldestQueuedEpochSeconds],
  );
  if (epochs.length === 0) return null;
  return Math.max(0, Math.floor(now.getTime() / MS_PER_SECOND - Math.min(...epochs)));
};

export const createMetricsService = ({
  repository,
  clock,
  realtime,
  counters,
  retention,
  limits,
  readProcess = readProcessMemory,
}: MetricsServiceDeps) => {
  const startedAt = clock().getTime();
  let cached: { expiresAt: number; value: Promise<DatabaseSnapshot> } | undefined;

  const loadDatabaseSnapshot = async (now: Date): Promise<DatabaseSnapshot> => {
    const day = utcDay(now);
    const [rows, usage] = await Promise.all([
      repository.jobStatsByType(new Date(now.getTime() - METRICS_JOB_WINDOW_MS)),
      repository.platformUsageOn(day),
    ]);
    return {
      jobs: {
        queued: sum(rows, (row) => row.queued),
        running: sum(rows, (row) => row.running),
        doneLast24h: sum(rows, (row) => row.doneRecent),
        failedLast24h: sum(rows, (row) => row.failedRecent),
        oldestQueuedAgeSeconds: oldestAgeSeconds(rows, now),
        byType: Object.fromEntries(
          rows.map((row) => [row.type, { queued: row.queued, failedLast24h: row.failedRecent }]),
        ),
      },
      ai: {
        day,
        llmCalls: usage.llmCalls,
        embedCalls: usage.embedCalls,
        llmLimit: limits.llm,
        embedLimit: limits.embed,
      },
    };
  };

  const databaseSnapshot = (now: Date): Promise<DatabaseSnapshot> => {
    if (cached && cached.expiresAt > now.getTime()) return cached.value;
    const value = loadDatabaseSnapshot(now);
    const entry = { expiresAt: now.getTime() + METRICS_SNAPSHOT_TTL_MS, value };
    cached = entry;
    value.catch(() => {
      if (cached === entry) cached = undefined;
    });
    return value;
  };

  return {
    snapshot: async (): Promise<MetricsResponse> => {
      const now = clock();
      const database = await databaseSnapshot(now);
      return {
        generatedAt: now.toISOString(),
        uptimeSeconds: Math.floor((now.getTime() - startedAt) / MS_PER_SECOND),
        process: readProcess(),
        http: counters.snapshot(),
        ...database,
        sockets: realtime.countSockets(),
        retention: retention.get(),
      };
    },
  };
};

export type MetricsService = ReturnType<typeof createMetricsService>;
