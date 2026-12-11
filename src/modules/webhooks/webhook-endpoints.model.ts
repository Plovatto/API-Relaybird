import {
  WEBHOOK_DESCRIPTION_MAX_LENGTH,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_URL,
} from '../../config/webhooks.js';
import {
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_DISABLED_REASONS,
  type Organization,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
} from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

export const WebhookOrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const WebhookParamsSchema = z.object({ orgId: z.uuid(), id: z.uuid() });

const UrlSchema = z.string().min(1).max(WEBHOOK_URL.maxLength);

const DescriptionSchema = z.string().trim().min(1).max(WEBHOOK_DESCRIPTION_MAX_LENGTH).nullable();

const EventsSchema = z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1).max(WEBHOOK_EVENT_TYPES.length);

export const CreateWebhookBodySchema = z.object({
  url: UrlSchema,
  description: DescriptionSchema.optional(),
  events: EventsSchema,
});

export const UpdateWebhookBodySchema = z.object({
  url: UrlSchema.optional(),
  description: DescriptionSchema.optional(),
  events: EventsSchema.optional(),
  isActive: z.boolean().optional(),
});

export const WebhookEndpointSchema = z.object({
  id: z.uuid(),
  url: z.string(),
  description: z.string().nullable(),
  events: z.array(z.enum(WEBHOOK_EVENT_TYPES)),
  isActive: z.boolean(),
  disabledReason: z.enum(WEBHOOK_DISABLED_REASONS).nullable(),
  failingSince: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  lastDelivery: z
    .object({ status: z.enum(WEBHOOK_DELIVERY_STATUSES), at: z.iso.datetime() })
    .nullable(),
});

export const WebhookEndpointListResponseSchema = z.object({
  items: z.array(WebhookEndpointSchema),
});

export const CreateWebhookResponseSchema = z.object({
  endpoint: WebhookEndpointSchema,
  secret: z.string(),
});

export const RotateWebhookSecretResponseSchema = z.object({ secret: z.string() });

export type CreateWebhookBody = z.infer<typeof CreateWebhookBodySchema>;
export type UpdateWebhookBody = z.infer<typeof UpdateWebhookBodySchema>;
export type WebhookEndpointResponse = z.infer<typeof WebhookEndpointSchema>;
export type WebhookEndpointListResponse = z.infer<typeof WebhookEndpointListResponseSchema>;
export type CreateWebhookResponse = z.infer<typeof CreateWebhookResponseSchema>;
export type RotateWebhookSecretResponse = z.infer<typeof RotateWebhookSecretResponseSchema>;

export interface LastDelivery {
  status: WebhookDeliveryStatus;
  at: Date;
}

export interface WebhookEndpointRecord {
  endpoint: WebhookEndpoint;
  lastDelivery: LastDelivery | null;
}

export interface WebhookActor {
  userId: string;
  membershipId: string;
  organization: Pick<Organization, 'id' | 'plan'>;
  ip: string | undefined;
}
