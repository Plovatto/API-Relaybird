import { and, desc, eq, gte, inArray, ne, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  webhookDeliveries,
  webhookEndpoints,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  type WebhookEventType,
} from '../../database/schema/index.js';
import { scoped, type ScopedChanges, type ScopedInsert } from '../../database/scoped.js';
import type { PageCursor } from '../../lib/pagination.js';

export type WebhookDeliveryChanges = ScopedChanges<typeof webhookDeliveries>;

export type WebhookDeliveryInsert = ScopedInsert<typeof webhookDeliveries>;

export const listSubscribedEndpointIds = async (
  db: Database,
  organizationId: string,
  type: WebhookEventType,
): Promise<string[]> => {
  const rows = await db
    .select({ id: webhookEndpoints.id })
    .from(webhookEndpoints)
    .where(
      scoped(db, organizationId).within(
        webhookEndpoints,
        and(eq(webhookEndpoints.isActive, true), sql`${type} = any(${webhookEndpoints.events})`),
      ),
    );
  return rows.map(({ id }) => id);
};

export const insertWebhookDeliveries = (
  db: Database,
  organizationId: string,
  values: ScopedInsert<typeof webhookDeliveries>[],
): Promise<WebhookDelivery[]> => scoped(db, organizationId).insert(webhookDeliveries, values);

export const findWebhookDelivery = async (
  db: Database,
  organizationId: string,
  deliveryId: string,
): Promise<WebhookDelivery | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    webhookDeliveries,
    eq(webhookDeliveries.id, deliveryId),
  );
  return row;
};

export const findEndpointDelivery = async (
  db: Database,
  organizationId: string,
  endpointId: string,
  deliveryId: string,
): Promise<WebhookDelivery | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    webhookDeliveries,
    and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.endpointId, endpointId)),
  );
  return row;
};

export interface EndpointDeliveryFilters {
  endpointId: string;
  since: Date;
  status: WebhookDeliveryStatus | undefined;
  cursor: PageCursor | undefined;
  limit: number;
}

export const listEndpointDeliveries = (
  db: Database,
  organizationId: string,
  { endpointId, since, status, cursor, limit }: EndpointDeliveryFilters,
): Promise<WebhookDelivery[]> =>
  db
    .select()
    .from(webhookDeliveries)
    .where(
      scoped(db, organizationId).within(
        webhookDeliveries,
        and(
          eq(webhookDeliveries.endpointId, endpointId),
          gte(webhookDeliveries.createdAt, since),
          status ? eq(webhookDeliveries.status, status) : undefined,
          cursor
            ? or(
                lt(webhookDeliveries.createdAt, cursor.createdAt),
                and(
                  eq(webhookDeliveries.createdAt, cursor.createdAt),
                  lt(webhookDeliveries.id, cursor.id),
                ),
              )
            : undefined,
        ),
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
    .limit(limit + 1);

export const updatePendingWebhookDelivery = async (
  db: Database,
  organizationId: string,
  deliveryId: string,
  changes: WebhookDeliveryChanges,
): Promise<WebhookDelivery | undefined> => {
  const [row] = await scoped(db, organizationId).update(
    webhookDeliveries,
    changes,
    and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.status, 'pending')),
  );
  return row;
};

export const cancelPendingDeliveries = async (
  db: Database,
  organizationId: string,
  endpointId: string,
  now: Date,
): Promise<void> => {
  await scoped(db, organizationId).update(
    webhookDeliveries,
    { status: 'canceled', nextAttemptAt: null, updatedAt: now },
    and(eq(webhookDeliveries.endpointId, endpointId), eq(webhookDeliveries.status, 'pending')),
  );
};

export const pruneWebhookDeliveries = async (
  db: Database,
  organizationId: string,
  endpointId: string,
  olderThan: Date,
  batchSize: number,
): Promise<void> => {
  const stale = db
    .select({ id: webhookDeliveries.id })
    .from(webhookDeliveries)
    .where(
      scoped(db, organizationId).within(
        webhookDeliveries,
        and(
          eq(webhookDeliveries.endpointId, endpointId),
          ne(webhookDeliveries.status, 'pending'),
          lt(webhookDeliveries.createdAt, olderThan),
        ),
      ),
    )
    .limit(batchSize);
  await scoped(db, organizationId).remove(webhookDeliveries, inArray(webhookDeliveries.id, stale));
};
