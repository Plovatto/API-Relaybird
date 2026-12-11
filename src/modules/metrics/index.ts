import type { Router } from 'express';
import type { RateLimitConfig } from '../../config/limits.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { RealtimeHub } from '../../sockets/index.js';
import { createHttpCounters } from './http-counters.js';
import { createMetricsRepository } from './metrics.repository.js';
import { createMetricsRouter } from './metrics.routes.js';
import { createMetricsService, type RetentionSummaryStore } from './metrics.service.js';

export interface MetricsModuleDeps {
  db: Database;
  clock: Clock;
  realtime: Pick<RealtimeHub, 'countSockets'>;
  retention: RetentionSummaryStore;
  metricsToken: string;
  rateLimit: RateLimitConfig;
  limits: { llm: number; embed: number };
}

export const createMetricsModule = ({
  db,
  clock,
  realtime,
  retention,
  metricsToken,
  rateLimit,
  limits,
}: MetricsModuleDeps): { router: Router; httpCounters: ReturnType<typeof createHttpCounters> } => {
  const httpCounters = createHttpCounters();
  const service = createMetricsService({
    repository: createMetricsRepository(db),
    clock,
    realtime,
    counters: httpCounters,
    retention,
    limits,
  });
  return { router: createMetricsRouter({ service, metricsToken, rateLimit }), httpCounters };
};

export { registerMetricsOpenApi } from './metrics.openapi.js';
export { createRetentionSummaryStore, type RetentionSummaryStore } from './metrics.service.js';
export type { RetentionSummary } from './metrics.model.js';
