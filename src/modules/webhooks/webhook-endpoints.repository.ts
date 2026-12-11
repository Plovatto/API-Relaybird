import { and, count, desc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  webhookDeliveries,
  webhookEndpoints,
  type WebhookEndpoint,
} from '../../database/schema/index.js';
import { scoped, type ScopedChanges, type ScopedInsert } from '../../database/scoped.js';
import type { LastDelivery } from './webhook-endpoints.model.js';

export type WebhookEndpointChanges = ScopedChanges<typeof webhookEndpoints>;

export const listWebhookEndpoints = (
  db: Database,
  organizationId: string,
): Promise<WebhookEndpoint[]> =>
  db
    .select()
    .from(webhookEndpoints)
    .where(scoped(db, organizationId).within(webhookEndpoints, undefined))
    .orderBy(webhookEndpoints.createdAt, webhookEndpoints.id);

export const findWebhookEndpoint = async (
  db: Database,
  organizationId: string,
  endpointId: string,
): Promise<WebhookEndpoint | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    webhookEndpoints,
    eq(webhookEndpoints.id, endpointId),
  );
  return row;
};

export const countWebhookEndpoints = async (
  db: Database,
  organizationId: string,
): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(webhookEndpoints)
    .where(scoped(db, organizationId).within(webhookEndpoints, undefined));
  return row?.total ?? 0;
};

export const insertWebhookEndpoint = async (
  db: Database,
  organizationId: string,
  values: ScopedInsert<typeof webhookEndpoints>,
): Promise<WebhookEndpoint | undefined> => {
  const [row] = await scoped(db, organizationId).insert(webhookEndpoints, [values]);
  return row;
};

export const updateWebhookEndpoint = async (
  db: Database,
  organizationId: string,
  endpointId: string,
  changes: WebhookEndpointChanges,
): Promise<WebhookEndpoint | undefined> => {
  const [row] = await scoped(db, organizationId).update(
    webhookEndpoints,
    changes,
    eq(webhookEndpoints.id, endpointId),
  );
  return row;
};

export const deleteWebhookEndpoint = async (
  db: Database,
  organizationId: string,
  endpointId: string,
): Promise<boolean> => {
  const removed = await scoped(db, organizationId).remove(
    webhookEndpoints,
    eq(webhookEndpoints.id, endpointId),
  );
  return removed.length > 0;
};

export const markWebhookEndpointFailing = async (
  db: Database,
  organizationId: string,
  endpointId: string,
  now: Date,
): Promise<void> => {
  await db
    .update(webhookEndpoints)
    .set({
      failingSince: sql`coalesce(${webhookEndpoints.failingSince}, ${now.toISOString()}::timestamptz)`,
    })
    .where(
      scoped(db, organizationId).within(
        webhookEndpoints,
        and(eq(webhookEndpoints.id, endpointId), eq(webhookEndpoints.isActive, true)),
      ),
    );
};

export const clearWebhookEndpointFailing = async (
  db: Database,
  organizationId: string,
  endpointId: string,
): Promise<void> => {
  await db
    .update(webhookEndpoints)
    .set({ failingSince: null })
    .where(
      scoped(db, organizationId).within(
        webhookEndpoints,
        and(eq(webhookEndpoints.id, endpointId), isNotNull(webhookEndpoints.failingSince)),
      ),
    );
};

export const disableFailingWebhookEndpoint = async (
  db: Database,
  organizationId: string,
  endpointId: string,
  now: Date,
  failingBefore: Date,
): Promise<boolean> => {
  const disabled = await db
    .update(webhookEndpoints)
    .set({ isActive: false, disabledReason: 'failing', updatedAt: now })
    .where(
      scoped(db, organizationId).within(
        webhookEndpoints,
        and(
          eq(webhookEndpoints.id, endpointId),
          eq(webhookEndpoints.isActive, true),
          lte(webhookEndpoints.failingSince, failingBefore),
        ),
      ),
    )
    .returning({ id: webhookEndpoints.id });
  return disabled.length > 0;
};

export const latestDeliveries = async (
  db: Database,
  organizationId: string,
  endpointIds: string[],
): Promise<Map<string, LastDelivery>> => {
  if (endpointIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([webhookDeliveries.endpointId], {
      endpointId: webhookDeliveries.endpointId,
      status: webhookDeliveries.status,
      lastAttemptAt: webhookDeliveries.lastAttemptAt,
      createdAt: webhookDeliveries.createdAt,
    })
    .from(webhookDeliveries)
    .where(
      scoped(db, organizationId).within(
        webhookDeliveries,
        inArray(webhookDeliveries.endpointId, endpointIds),
      ),
    )
    .orderBy(webhookDeliveries.endpointId, desc(webhookDeliveries.createdAt));
  return new Map(
    rows.map((row) => [
      row.endpointId,
      { status: row.status, at: row.lastAttemptAt ?? row.createdAt },
    ]),
  );
};
