import { WEBHOOK_DELIVER_JOB } from '../../config/webhooks.js';
import type { Database } from '../../database/client.js';
import type { WebhookDelivery, webhookDeliveries } from '../../database/schema/index.js';
import type { ScopedInsert } from '../../database/scoped.js';
import { enqueue } from '../../jobs/enqueue.js';
import { insertWebhookDeliveries } from './webhook-deliveries.repository.js';

export const queueWebhookDeliveries = async (
  tx: Database,
  organizationId: string,
  values: ScopedInsert<typeof webhookDeliveries>[],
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
