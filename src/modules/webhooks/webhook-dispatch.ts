import { v7 as uuidv7 } from 'uuid';
import type { Logger } from 'pino';
import {
  WEBHOOK_DELIVER_JOB,
  WEBHOOK_DELIVERY,
  WEBHOOK_EVENT_ID_PREFIX,
} from '../../config/webhooks.js';
import type { Database } from '../../database/client.js';
import type { WebhookEventType } from '../../database/schema/index.js';
import { enqueue } from '../../jobs/enqueue.js';
import type { Clock } from '../../lib/clock.js';
import {
  insertWebhookDeliveries,
  listSubscribedEndpointIds,
  pruneWebhookDeliveries,
} from './webhook-deliveries.repository.js';

type WebhookEventData = Record<string, unknown>;

type WebhookEventBuilder = () => WebhookEventData | Promise<WebhookEventData>;

export interface WebhookEventsPort {
  emit(
    organizationId: string,
    type: WebhookEventType,
    buildData: WebhookEventBuilder,
  ): Promise<void>;
}

export const noopWebhookEventsPort: WebhookEventsPort = { emit: () => Promise.resolve() };

interface WebhookEventsDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
}

const newWebhookEventId = (): string => `${WEBHOOK_EVENT_ID_PREFIX}${uuidv7().replaceAll('-', '')}`;

export const createWebhookEventsPort = ({
  db,
  clock,
  logger,
}: WebhookEventsDeps): WebhookEventsPort => {
  const fanOut = async (
    organizationId: string,
    type: WebhookEventType,
    buildData: WebhookEventBuilder,
  ): Promise<void> => {
    const endpointIds = await listSubscribedEndpointIds(db, organizationId, type);
    if (endpointIds.length === 0) return;
    const data = await buildData();
    const eventId = newWebhookEventId();
    const createdAt = clock();
    const staleBefore = new Date(createdAt.getTime() - WEBHOOK_DELIVERY.logRetentionMs);
    await db.transaction(async (tx) => {
      const deliveries = await insertWebhookDeliveries(
        tx,
        organizationId,
        endpointIds.map((endpointId) => ({
          id: uuidv7(),
          endpointId,
          eventId,
          eventType: type,
          eventCreatedAt: createdAt,
          payload: data,
          maxAttempts: WEBHOOK_DELIVERY.maxAttempts,
          createdAt,
          updatedAt: createdAt,
        })),
      );
      for (const { id } of deliveries) {
        await enqueue(tx, {
          type: WEBHOOK_DELIVER_JOB,
          payload: { organizationId, deliveryId: id },
          maxAttempts: WEBHOOK_DELIVERY.maxAttempts,
        });
      }
      for (const endpointId of endpointIds) {
        await pruneWebhookDeliveries(
          tx,
          organizationId,
          endpointId,
          staleBefore,
          WEBHOOK_DELIVERY.pruneBatchSize,
        );
      }
    });
  };

  const emit: WebhookEventsPort['emit'] = async (organizationId, type, buildData) => {
    try {
      await fanOut(organizationId, type, buildData);
    } catch (error) {
      logger.error(
        { organizationId, type, errorName: error instanceof Error ? error.name : 'UnknownError' },
        'webhook event emission failed',
      );
    }
  };

  return { emit };
};
