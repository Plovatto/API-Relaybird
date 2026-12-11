import { z } from '../../lib/zod.js';

export const RetentionSummarySchema = z
  .object({
    startedAt: z.string(),
    finishedAt: z.string(),
    mode: z.string(),
    finished: z.boolean(),
    counts: z.record(z.string(), z.number().int()),
  })
  .openapi('RetentionSummary');

export type RetentionSummary = z.infer<typeof RetentionSummarySchema>;

export const MetricsResponseSchema = z
  .object({
    generatedAt: z.string(),
    uptimeSeconds: z.number().int(),
    process: z.object({ rssBytes: z.number().int(), heapUsedBytes: z.number().int() }),
    http: z.object({
      requests: z.number().int(),
      responses4xx: z.number().int(),
      responses5xx: z.number().int(),
    }),
    jobs: z.object({
      queued: z.number().int(),
      running: z.number().int(),
      doneLast24h: z.number().int(),
      failedLast24h: z.number().int(),
      oldestQueuedAgeSeconds: z.number().int().nullable(),
      byType: z.record(
        z.string(),
        z.object({ queued: z.number().int(), failedLast24h: z.number().int() }),
      ),
    }),
    ai: z.object({
      day: z.string(),
      llmCalls: z.number().int(),
      embedCalls: z.number().int(),
      llmLimit: z.number().int(),
      embedLimit: z.number().int(),
    }),
    sockets: z.object({ staff: z.number().int(), visitor: z.number().int() }),
    retention: RetentionSummarySchema.nullable(),
  })
  .openapi('MetricsResponse');

export type MetricsResponse = z.infer<typeof MetricsResponseSchema>;
