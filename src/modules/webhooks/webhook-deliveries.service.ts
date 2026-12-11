import { v7 as uuidv7 } from 'uuid';
import {
  WEBHOOK_DELIVERY,
  WEBHOOK_TEST_EVENT_TYPE,
  WEBHOOK_TEST_RATE_LIMIT,
} from '../../config/webhooks.js';
import type { Database } from '../../database/client.js';
import type { WebhookDelivery, webhookDeliveries } from '../../database/schema/index.js';
import type { ScopedInsert } from '../../database/scoped.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { decodeCursor, toPage } from '../../lib/pagination.js';
import { createKeyedEventLimiter } from '../../sockets/event-limiter.js';
import type {
  WebhookDeliveriesQuery,
  WebhookDeliveryEnvelopeResponse,
  WebhookDeliveryListResponse,
  WebhookDeliveryResponse,
} from './webhook-deliveries.model.js';
import {
  findEndpointDelivery,
  listEndpointDeliveries,
} from './webhook-deliveries.repository.js';
import { queueWebhookDeliveries } from './webhook-delivery-queue.js';
import { deliveryEnvelope, newWebhookEventId } from './webhook-envelope.js';
import { findWebhookEndpoint } from './webhook-endpoints.repository.js';
import { webhooksMessages } from './webhooks.messages.js';

export interface WebhookDeliveriesServiceDeps {
  db: Database;
  clock: Clock;
}

const TEST_EVENT_MESSAGE = 'This is a test event sent from Relaybird.';

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const toResponse = (delivery: WebhookDelivery): WebhookDeliveryResponse => ({
  id: delivery.id,
  eventId: delivery.eventId,
  eventType: delivery.eventType,
  isTest: delivery.isTest,
  status: delivery.status,
  attempt: delivery.attempt,
  maxAttempts: delivery.maxAttempts,
  responseStatus: delivery.responseStatus,
  responseExcerpt: delivery.responseExcerpt,
  errorCode: delivery.errorCode,
  durationMs: delivery.durationMs,
  lastAttemptAt: delivery.lastAttemptAt?.toISOString() ?? null,
  nextAttemptAt: delivery.nextAttemptAt?.toISOString() ?? null,
  createdAt: delivery.createdAt.toISOString(),
  body: deliveryEnvelope(delivery),
});

export const createWebhookDeliveriesService = ({ db, clock }: WebhookDeliveriesServiceDeps) => {
  const limiter = createKeyedEventLimiter(WEBHOOK_TEST_RATE_LIMIT, clock);

  const requireEndpoint = async (organizationId: string, endpointId: string): Promise<void> => {
    if (!(await findWebhookEndpoint(db, organizationId, endpointId))) throw notFound();
  };

  const consumeSendBudget = (endpointId: string): void => {
    if (limiter.allow(endpointId)) return;
    throw new AppError(429, 'RATE_LIMITED', messages.RATE_LIMITED, {
      retryAfterSeconds: limiter.retryAfterSeconds(endpointId),
    });
  };

  const queueOne = async (
    organizationId: string,
    values: ScopedInsert<typeof webhookDeliveries>,
  ): Promise<WebhookDeliveryEnvelopeResponse> => {
    const [delivery] = await db.transaction((tx) =>
      queueWebhookDeliveries(tx, organizationId, [values]),
    );
    if (!delivery) throw new AppError(500, 'INTERNAL_ERROR', messages.INTERNAL_ERROR);
    return { delivery: toResponse(delivery) };
  };

  const list = async (
    organizationId: string,
    endpointId: string,
    { status, cursor, limit }: WebhookDeliveriesQuery,
  ): Promise<WebhookDeliveryListResponse> => {
    await requireEndpoint(organizationId, endpointId);
    const rows = await listEndpointDeliveries(db, organizationId, {
      endpointId,
      since: new Date(clock().getTime() - WEBHOOK_DELIVERY.logRetentionMs),
      status,
      cursor: cursor ? decodeCursor(cursor) : undefined,
      limit,
    });
    const page = toPage(rows, limit, ({ createdAt, id }) => ({ createdAt, id }));
    return { items: page.items.map(toResponse), nextCursor: page.nextCursor };
  };

  const redeliver = async (
    organizationId: string,
    endpointId: string,
    deliveryId: string,
  ): Promise<WebhookDeliveryEnvelopeResponse> => {
    const original = await findEndpointDelivery(db, organizationId, endpointId, deliveryId);
    if (!original) throw notFound();
    if (original.status === 'pending') {
      throw new AppError(400, 'INVALID_TRANSITION', webhooksMessages.DELIVERY_PENDING);
    }
    consumeSendBudget(endpointId);
    const now = clock();
    return queueOne(organizationId, {
      id: uuidv7(),
      endpointId,
      eventId: original.eventId,
      eventType: original.eventType,
      eventCreatedAt: original.eventCreatedAt,
      payload: original.payload,
      isTest: original.isTest,
      maxAttempts: original.isTest ? 1 : WEBHOOK_DELIVERY.maxAttempts,
      createdAt: now,
      updatedAt: now,
    });
  };

  const sendTest = async (
    organizationId: string,
    endpointId: string,
  ): Promise<WebhookDeliveryEnvelopeResponse> => {
    await requireEndpoint(organizationId, endpointId);
    consumeSendBudget(endpointId);
    const now = clock();
    return queueOne(organizationId, {
      id: uuidv7(),
      endpointId,
      eventId: newWebhookEventId(),
      eventType: WEBHOOK_TEST_EVENT_TYPE,
      eventCreatedAt: now,
      payload: { endpointId, message: TEST_EVENT_MESSAGE },
      isTest: true,
      maxAttempts: 1,
      createdAt: now,
      updatedAt: now,
    });
  };

  return { list, redeliver, sendTest };
};

export type WebhookDeliveriesService = ReturnType<typeof createWebhookDeliveriesService>;
