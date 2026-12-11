import { describe, expect, it, vi } from 'vitest';
import { METRICS_SNAPSHOT_TTL_MS } from '../../../src/config/metrics.js';
import { createHttpCounters } from '../../../src/modules/metrics/http-counters.js';
import type { MetricsRepository } from '../../../src/modules/metrics/metrics.repository.js';
import {
  createMetricsService,
  createRetentionSummaryStore,
} from '../../../src/modules/metrics/metrics.service.js';

const build = (failures = 0) => {
  let now = new Date('2026-12-11T10:00:00.000Z');
  let remainingFailures = failures;
  const repository = {
    jobStatsByType: vi.fn(() => {
      if (remainingFailures > 0) {
        remainingFailures -= 1;
        return Promise.reject(new Error('database down'));
      }
      return Promise.resolve([]);
    }),
    platformUsageOn: vi.fn(() => Promise.resolve({ llmCalls: 1, embedCalls: 2 })),
  } satisfies MetricsRepository;
  const retention = createRetentionSummaryStore();
  const service = createMetricsService({
    repository,
    clock: () => now,
    realtime: { countSockets: () => ({ staff: 2, visitor: 3 }) },
    counters: createHttpCounters(),
    retention,
    limits: { llm: 100, embed: 200 },
  });
  return {
    service,
    repository,
    retention,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
};

describe('metrics service', () => {
  it('RNF-12 the database snapshot is reused within 15 s', async () => {
    const { service, repository, advance } = build();

    await service.snapshot();
    advance(METRICS_SNAPSHOT_TTL_MS - 1);
    const reused = await service.snapshot();
    advance(1);
    await service.snapshot();

    expect(repository.jobStatsByType).toHaveBeenCalledTimes(2);
    expect(reused.generatedAt).toBe('2026-12-11T10:00:14.999Z');
    expect(reused.sockets).toEqual({ staff: 2, visitor: 3 });
    expect(reused.ai).toEqual({
      day: '2026-12-11',
      llmCalls: 1,
      embedCalls: 2,
      llmLimit: 100,
      embedLimit: 200,
    });
  });

  it('RNF-12 a failed snapshot is not cached', async () => {
    const { service, repository } = build(1);

    await expect(service.snapshot()).rejects.toThrow('database down');
    await expect(service.snapshot()).resolves.toMatchObject({ jobs: { queued: 0 } });

    expect(repository.jobStatsByType).toHaveBeenCalledTimes(2);
  });

  it('RNF-12 the retention summary is null until it is set', async () => {
    const { service, retention } = build();
    const summary = {
      startedAt: '2026-12-11T03:00:00.000Z',
      finishedAt: '2026-12-11T03:01:00.000Z',
      mode: 'run',
      finished: true,
      counts: { conversations: 4 },
    };

    expect((await service.snapshot()).retention).toBeNull();
    retention.set(summary);

    expect((await service.snapshot()).retention).toEqual(summary);
  });
});
