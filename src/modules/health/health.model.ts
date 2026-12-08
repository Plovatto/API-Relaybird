import { z } from '../../lib/zod.js';

export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    database: z.enum(['up', 'down']),
    storage: z.enum(['up', 'down']),
  }),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
