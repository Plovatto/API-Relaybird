import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../../src/database/migrate.js';
import { WEBHOOK_EVENT_TYPES } from '../../src/config/webhooks.js';
import { scoped } from '../../src/database/scoped.js';
import {
  auditEvents,
  AUDIT_EVENT_TYPES,
  conversations,
  organizations,
  stripeEvents,
  visitors,
  webhookDeliveries,
  webhookEndpoints,
  type PlanStatus,
  type WebhookDeliveryErrorCode,
  type WebhookDeliveryStatus,
  type WebhookDisabledReason,
  type WebhookEventType,
} from '../../src/database/schema/index.js';
import { buildAuditEvent } from '../helpers/audit-rows.js';
import { buildOrganization } from '../helpers/identity-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import {
  buildStripeEvent,
  buildWebhookDelivery,
  buildWebhookEndpoint,
} from '../helpers/webhook-rows.js';
import { buildConversation, buildVisitor } from '../helpers/widget-rows.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  await testDb.db.insert(organizations).values([orgA, orgB]);
  return { db: testDb.db, orgA, orgB };
};

const migrationStatements = (file: string) =>
  readFileSync(join(migrationsFolder, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '');

describe('billing, webhook and analytics schema on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RF-BIL-03 the migration applies after 0009 over existing rows and backfills the first times', async () => {
    const client = new PGlite({ extensions: { vector } });
    closers.push(() => client.close());
    const files = readdirSync(migrationsFolder)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    const billingFile = files.indexOf('0010_billing_webhooks_analytics.sql');
    for (const file of files.slice(0, billingFile)) {
      for (const statement of migrationStatements(file)) {
        await client.exec(statement);
      }
    }
    const organization = buildOrganization({ plan: 'pro' });
    const visitor = buildVisitor(organization.id);
    const conversation = buildConversation(organization.id, visitor.id);
    await client.query(`INSERT INTO organizations (id, name, slug, plan) VALUES ($1, $2, $3, $4)`, [
      organization.id,
      organization.name,
      organization.slug,
      'pro',
    ]);
    await client.query(
      `INSERT INTO visitors (id, organization_id, token_hash, locale, expires_at) VALUES ($1, $2, $3, $4, $5)`,
      [visitor.id, organization.id, visitor.tokenHash, 'en', '2026-06-01T12:00:00.000Z'],
    );
    await client.query(
      `INSERT INTO conversations (id, organization_id, visitor_id, status, locale, handoff_at, assigned_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        conversation.id,
        organization.id,
        visitor.id,
        'assigned',
        'en',
        '2026-05-01T10:00:00.000Z',
        '2026-05-01T10:05:00.000Z',
      ],
    );

    for (const file of files.slice(billingFile)) {
      for (const statement of migrationStatements(file)) {
        await client.exec(statement);
      }
    }

    const db = drizzle(client);
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, organization.id));
    const [row] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversation.id));
    expect(org).toMatchObject({
      plan: 'pro',
      planStatus: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      pastDueSince: null,
      retentionGraceUntil: null,
    });
    expect(row?.firstHandoffAt).toEqual(new Date('2026-05-01T10:00:00.000Z'));
    expect(row?.firstAssignedAt).toEqual(new Date('2026-05-01T10:05:00.000Z'));
  });

  it('RF-BIL-03 the plan status CHECK accepts every status and rejects an unknown one', async () => {
    const { db, orgA } = await openDb();
    const statuses: PlanStatus[] = [
      'incomplete',
      'incomplete_expired',
      'trialing',
      'active',
      'past_due',
      'canceled',
      'unpaid',
      'paused',
    ];

    for (const planStatus of statuses) {
      await expect(
        db.update(organizations).set({ planStatus }).where(eq(organizations.id, orgA.id)),
      ).resolves.toBeDefined();
    }
    await expect(
      db
        .update(organizations)
        .set({ planStatus: 'expired' as PlanStatus })
        .where(eq(organizations.id, orgA.id)),
    ).rejects.toThrow();
  });

  it('RF-BIL-03 two organizations cannot share a stripe customer id', async () => {
    const { db, orgA, orgB } = await openDb();

    await db
      .update(organizations)
      .set({ stripeCustomerId: 'cus_1' })
      .where(eq(organizations.id, orgA.id));

    await expect(
      db
        .update(organizations)
        .set({ stripeCustomerId: 'cus_1' })
        .where(eq(organizations.id, orgB.id)),
    ).rejects.toThrow();
  });

  it('RF-BIL-03 organizations without a stripe customer id can coexist', async () => {
    const { db } = await openDb();

    await expect(db.insert(organizations).values(buildOrganization())).resolves.toBeDefined();
  });

  it('RN-22 stripe events are keyed by the Stripe event id', async () => {
    const { db } = await openDb();
    const event = buildStripeEvent();

    await db.insert(stripeEvents).values(event);

    await expect(db.insert(stripeEvents).values(event)).rejects.toThrow();
    await expect(
      db.insert(stripeEvents).values(buildStripeEvent({ id: 'evt_other' })),
    ).resolves.toBeDefined();
  });

  it('RF-HOOK-01 the endpoint CHECKs reject an empty events list, an unknown event and the test event', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db
        .insert(webhookEndpoints)
        .values(buildWebhookEndpoint(orgA.id, { events: [...WEBHOOK_EVENT_TYPES] })),
    ).resolves.toBeDefined();
    await expect(
      db.insert(webhookEndpoints).values(buildWebhookEndpoint(orgA.id, { events: [] })),
    ).rejects.toThrow();
    await expect(
      db
        .insert(webhookEndpoints)
        .values(
          buildWebhookEndpoint(orgA.id, { events: ['conversation.deleted' as WebhookEventType] }),
        ),
    ).rejects.toThrow();
    await expect(
      db
        .insert(webhookEndpoints)
        .values(buildWebhookEndpoint(orgA.id, { events: ['webhook.test' as WebhookEventType] })),
    ).rejects.toThrow();
  });

  it('RF-HOOK-01 the endpoint url CHECK accepts 2048 characters and rejects 2049', async () => {
    const { db, orgA } = await openDb();
    const url = (length: number) => `https://example.com/${'a'.repeat(length - 20)}`;

    await expect(
      db.insert(webhookEndpoints).values(buildWebhookEndpoint(orgA.id, { url: url(2048) })),
    ).resolves.toBeDefined();
    await expect(
      db.insert(webhookEndpoints).values(buildWebhookEndpoint(orgA.id, { url: url(2049) })),
    ).rejects.toThrow();
  });

  it('RF-HOOK-01 the endpoint description CHECK accepts 1 to 200 characters and null', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(webhookEndpoints).values(buildWebhookEndpoint(orgA.id, { description: null })),
    ).resolves.toBeDefined();
    await expect(
      db.insert(webhookEndpoints).values(buildWebhookEndpoint(orgA.id, { description: 'a' })),
    ).resolves.toBeDefined();
    await expect(
      db
        .insert(webhookEndpoints)
        .values(buildWebhookEndpoint(orgA.id, { description: 'a'.repeat(200) })),
    ).resolves.toBeDefined();
    await expect(
      db.insert(webhookEndpoints).values(buildWebhookEndpoint(orgA.id, { description: '' })),
    ).rejects.toThrow();
    await expect(
      db
        .insert(webhookEndpoints)
        .values(buildWebhookEndpoint(orgA.id, { description: 'a'.repeat(201) })),
    ).rejects.toThrow();
  });

  it('RF-HOOK-05 the disabled reason CHECK accepts failing and rejects anything else', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db
        .insert(webhookEndpoints)
        .values(buildWebhookEndpoint(orgA.id, { isActive: false, disabledReason: 'failing' })),
    ).resolves.toBeDefined();
    await expect(
      db
        .insert(webhookEndpoints)
        .values(
          buildWebhookEndpoint(orgA.id, { disabledReason: 'manual' as WebhookDisabledReason }),
        ),
    ).rejects.toThrow();
  });

  it('RF-HOOK-05 the delivery CHECKs reject a bad status and a bad error code', async () => {
    const { db, orgA } = await openDb();
    const endpoint = buildWebhookEndpoint(orgA.id);
    await db.insert(webhookEndpoints).values(endpoint);
    const statuses: WebhookDeliveryStatus[] = ['pending', 'succeeded', 'failed', 'canceled'];
    const errorCodes: WebhookDeliveryErrorCode[] = [
      'TIMEOUT',
      'CONNECTION_FAILED',
      'URL_BLOCKED',
      'REDIRECT_NOT_FOLLOWED',
      'HTTP_ERROR',
    ];

    for (const status of statuses) {
      await expect(
        db.insert(webhookDeliveries).values(buildWebhookDelivery(orgA.id, endpoint.id, { status })),
      ).resolves.toBeDefined();
    }
    for (const errorCode of errorCodes) {
      await expect(
        db
          .insert(webhookDeliveries)
          .values(buildWebhookDelivery(orgA.id, endpoint.id, { errorCode })),
      ).resolves.toBeDefined();
    }
    await expect(
      db
        .insert(webhookDeliveries)
        .values(
          buildWebhookDelivery(orgA.id, endpoint.id, { status: 'done' as WebhookDeliveryStatus }),
        ),
    ).rejects.toThrow();
    await expect(
      db.insert(webhookDeliveries).values(
        buildWebhookDelivery(orgA.id, endpoint.id, {
          errorCode: 'DNS_FAILED' as WebhookDeliveryErrorCode,
        }),
      ),
    ).rejects.toThrow();
  });

  it('RF-HOOK-05 the response excerpt CHECK counts bytes and caps at 1024', async () => {
    const { db, orgA } = await openDb();
    const endpoint = buildWebhookEndpoint(orgA.id);
    await db.insert(webhookEndpoints).values(endpoint);

    await expect(
      db
        .insert(webhookDeliveries)
        .values(buildWebhookDelivery(orgA.id, endpoint.id, { responseExcerpt: 'a'.repeat(1024) })),
    ).resolves.toBeDefined();
    await expect(
      db
        .insert(webhookDeliveries)
        .values(buildWebhookDelivery(orgA.id, endpoint.id, { responseExcerpt: 'a'.repeat(1025) })),
    ).rejects.toThrow();
    await expect(
      db
        .insert(webhookDeliveries)
        .values(buildWebhookDelivery(orgA.id, endpoint.id, { responseExcerpt: 'é'.repeat(513) })),
    ).rejects.toThrow();
  });

  it('RN-01 scoped selects on webhook endpoints and deliveries never return another organization rows', async () => {
    const { db, orgA, orgB } = await openDb();
    const endpointA = buildWebhookEndpoint(orgA.id);
    const endpointB = buildWebhookEndpoint(orgB.id);
    await db.insert(webhookEndpoints).values([endpointA, endpointB]);
    await db
      .insert(webhookDeliveries)
      .values([
        buildWebhookDelivery(orgA.id, endpointA.id),
        buildWebhookDelivery(orgB.id, endpointB.id),
      ]);

    const endpoints = await scoped(db, orgA.id).select(webhookEndpoints);
    const deliveries = await scoped(db, orgA.id).select(webhookDeliveries);

    expect(endpoints.map((row) => row.organizationId)).toEqual([orgA.id]);
    expect(deliveries.map((row) => row.organizationId)).toEqual([orgA.id]);
  });

  it('RF-ORG-10 organization purge cascades endpoints and deliveries', async () => {
    const { db, orgA, orgB } = await openDb();
    const endpointA = buildWebhookEndpoint(orgA.id);
    const endpointB = buildWebhookEndpoint(orgB.id);
    await db.insert(webhookEndpoints).values([endpointA, endpointB]);
    await db
      .insert(webhookDeliveries)
      .values([
        buildWebhookDelivery(orgA.id, endpointA.id),
        buildWebhookDelivery(orgB.id, endpointB.id),
      ]);

    await db.delete(organizations).where(eq(organizations.id, orgA.id));

    const endpoints = await db.select().from(webhookEndpoints);
    const deliveries = await db.select().from(webhookDeliveries);
    expect(endpoints.map((row) => row.organizationId)).toEqual([orgB.id]);
    expect(deliveries.map((row) => row.organizationId)).toEqual([orgB.id]);
  });

  it('RF-HOOK-01 deleting an endpoint cascades its deliveries', async () => {
    const { db, orgA } = await openDb();
    const [kept, removed] = [buildWebhookEndpoint(orgA.id), buildWebhookEndpoint(orgA.id)];
    await db.insert(webhookEndpoints).values([kept, removed]);
    await db
      .insert(webhookDeliveries)
      .values([buildWebhookDelivery(orgA.id, kept.id), buildWebhookDelivery(orgA.id, removed.id)]);

    await db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, removed.id));

    const deliveries = await db.select().from(webhookDeliveries);
    expect(deliveries.map((row) => row.endpointId)).toEqual([kept.id]);
  });

  it('RF-HOOK-01 the audit CHECK accepts every new billing and webhook type', async () => {
    const { db, orgA } = await openDb();
    const added = [
      'billing.checkout_started',
      'billing.portal_opened',
      'billing.plan_changed',
      'webhook.created',
      'webhook.updated',
      'webhook.deleted',
      'webhook.secret_rotated',
      'webhook.disabled',
    ] as const;

    for (const type of added) {
      expect(AUDIT_EVENT_TYPES).toContain(type);
      await expect(
        db.insert(auditEvents).values(buildAuditEvent(orgA.id, { type })),
      ).resolves.toBeDefined();
    }
  });

  it('RF-DASH-01 new conversations start with null first times', async () => {
    const { db, orgA } = await openDb();
    const visitor = buildVisitor(orgA.id);
    const conversation = buildConversation(orgA.id, visitor.id);
    await db.insert(visitors).values(visitor);
    await db.insert(conversations).values(conversation);

    const [row] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversation.id));

    expect(row).toMatchObject({ firstHandoffAt: null, firstAssignedAt: null });
  });
});
