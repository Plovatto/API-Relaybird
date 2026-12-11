import { WEBHOOK_DELIVER_JOB } from '../../config/webhooks.js';
import type { Database } from '../../database/client.js';
import type { WebhookDelivery } from '../../database/schema/index.js';
import { enqueue } from '../../jobs/enqueue.js';
import {
  insertWebhookDeliveries,
  type WebhookDeliveryInsert,
} from './webhook-deliveries.repository.js';

export const queueWebhookDeliveries = async (
  tx: Database,
  organizationId: string,
  values: WebhookDeliveryInsert[],
): Promise<WebhookDelivery[]> => {
  const deliveries = await insertWebhookDeliveries(tx, organizationId, values);
  for (const { id, maxAttempts } of deliveries) {
    await enqueue(tx, {
      type: WEBHOOK_DELIVER_JOB,
      payload: { organizationId, deliveryId: id },
      maxAttempts,
    });
  }
  return deliveries;
};
