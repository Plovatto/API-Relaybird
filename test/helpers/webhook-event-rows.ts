import { asc, eq } from 'drizzle-orm';
import { WEBHOOK_EVENT_TYPES } from '../../src/config/webhooks.js';
import { webhookDeliveries } from '../../src/database/schema/index.js';
import { sharedDb } from '../fixtures/app.js';
import { seedWebhookEndpoint } from './webhook-delivery-setup.js';

export const subscribeToAllEvents = (organizationId: string) =>
  seedWebhookEndpoint(sharedDb(), organizationId, { events: [...WEBHOOK_EVENT_TYPES] });

export const deliveredEvents = async (organizationId: string) => {
  const rows = await sharedDb()
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.organizationId, organizationId))
    .orderBy(asc(webhookDeliveries.createdAt), asc(webhookDeliveries.id));
  return rows.map(({ eventType, payload, organizationId: owner }) => ({
    type: eventType,
    payload,
    organizationId: owner,
  }));
};

export const deliveredTypes = async (organizationId: string): Promise<string[]> =>
  (await deliveredEvents(organizationId)).map(({ type }) => type);
