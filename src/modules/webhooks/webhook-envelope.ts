import { v7 as uuidv7 } from 'uuid';
import { WEBHOOK_EVENT_ID_PREFIX } from '../../config/webhooks.js';
import type { WebhookDelivery } from '../../database/schema/index.js';

export const newWebhookEventId = (): string =>
  `${WEBHOOK_EVENT_ID_PREFIX}${uuidv7().replaceAll('-', '')}`;

export interface WebhookEnvelope<T = unknown> {
  id: string;
  type: string;
  createdAt: string;
  organizationId: string;
  data: T;
}

export const serializeEnvelope = (envelope: WebhookEnvelope): string =>
  JSON.stringify({
    id: envelope.id,
    type: envelope.type,
    createdAt: envelope.createdAt,
    organizationId: envelope.organizationId,
    data: envelope.data,
  });

export const deliveryEnvelope = (
  delivery: WebhookDelivery,
): WebhookEnvelope<Record<string, unknown>> => ({
  id: delivery.eventId,
  type: delivery.eventType,
  createdAt: delivery.eventCreatedAt.toISOString(),
  organizationId: delivery.organizationId,
  data: delivery.payload,
});

export const serializeDeliveryBody = (delivery: WebhookDelivery): string =>
  serializeEnvelope(deliveryEnvelope(delivery));
