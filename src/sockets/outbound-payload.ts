import type { Logger } from 'pino';
import type { z } from '../lib/zod.js';

export type OutboundPayload = { ok: true; data: unknown } | { ok: false };

export const checkOutboundPayload = (
  logger: Logger,
  scope: 'staff' | 'visitor',
  schema: z.ZodType | undefined,
  event: string,
  payload: unknown,
): OutboundPayload => {
  if (!schema) {
    logger.error({ event }, `${scope} event refused: unknown event`);
    return { ok: false };
  }
  const parsed = schema.safeParse(payload);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issues = parsed.error.issues.map(({ code, path }) => ({
    code,
    path: path.map(String).join('.'),
  }));
  logger.error({ event, issues }, `${scope} event refused: invalid payload`);
  return { ok: false };
};
