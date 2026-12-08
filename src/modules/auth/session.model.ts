import { z } from '../../lib/zod.js';

export const SessionIdParamSchema = z.object({ id: z.uuid() });

export const SessionItemSchema = z.object({
  id: z.uuid(),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  current: z.boolean(),
});

export const SessionListResponseSchema = z.object({
  items: z.array(SessionItemSchema),
  nextCursor: z.null(),
});

export type SessionListResponse = z.infer<typeof SessionListResponseSchema>;
