import {
  WEBHOOK_DELIVERY_ERROR_CODES,
  WEBHOOK_DELIVERY_STATUSES,
} from '../../database/schema/index.js';
import { PageQuerySchema, pageResponseSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';

export const WebhookDeliveryParamsSchema = z.object({
  orgId: z.uuid(),
  id: z.uuid(),
  deliveryId: z.uuid(),
});

export const WebhookDeliveriesQuerySchema = PageQuerySchema.extend({
  status: z.enum(WEBHOOK_DELIVERY_STATUSES).optional(),
});

export const WebhookDeliveryBodySchema = z.object({
  id: z.string(),
  type: z.string(),
  createdAt: z.iso.datetime(),
  organizationId: z.uuid(),
  data: z.record(z.string(), z.unknown()),
});

export const WebhookDeliverySchema = z.object({
  id: z.uuid(),
  eventId: z.string(),
  eventType: z.string(),
  isTest: z.boolean(),
  status: z.enum(WEBHOOK_DELIVERY_STATUSES),
  attempt: z.number().int(),
  maxAttempts: z.number().int(),
  responseStatus: z.number().int().nullable(),
  responseExcerpt: z.string().nullable(),
  errorCode: z.enum(WEBHOOK_DELIVERY_ERROR_CODES).nullable(),
  durationMs: z.number().int().nullable(),
  lastAttemptAt: z.iso.datetime().nullable(),
  nextAttemptAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  body: WebhookDeliveryBodySchema,
});

export const WebhookDeliveryListResponseSchema = pageResponseSchema(WebhookDeliverySchema);

export const WebhookDeliveryResponseSchema = z.object({ delivery: WebhookDeliverySchema });

export type WebhookDeliveriesQuery = z.infer<typeof WebhookDeliveriesQuerySchema>;
export type WebhookDeliveryResponse = z.infer<typeof WebhookDeliverySchema>;
export type WebhookDeliveryListResponse = z.infer<typeof WebhookDeliveryListResponseSchema>;
export type WebhookDeliveryEnvelopeResponse = z.infer<typeof WebhookDeliveryResponseSchema>;
