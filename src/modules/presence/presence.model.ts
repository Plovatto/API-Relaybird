import { PRESENCE_STATUSES } from '../../config/conversations.js';
import { z } from '../../lib/zod.js';

export const PresenceParamsSchema = z.object({ orgId: z.uuid() });

export const PresenceItemSchema = z.object({
  membershipId: z.uuid(),
  displayName: z.string(),
  status: z.enum([...PRESENCE_STATUSES, 'offline']),
  lastSeenAt: z.iso.datetime().nullable(),
});

export const PresenceListResponseSchema = z.object({ items: z.array(PresenceItemSchema) });

export type PresenceListResponse = z.infer<typeof PresenceListResponseSchema>;
