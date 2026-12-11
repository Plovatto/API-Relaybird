import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { WEBHOOK_DELIVER_JOB, WEBHOOK_DELIVERY } from '../../../src/config/webhooks.js';
import { createLogger } from '../../../src/config/logger.js';
import { jobs, webhookDeliveries } from '../../../src/database/schema/index.js';
import { createWebhookEventsPort } from '../../../src/modules/webhooks/webhook-dispatch.js';
import { sharedDb } from '../../fixtures/app.js';
import { captureLines } from '../../helpers/log-capture.js';
import {
  createManualClock,
  seedWebhookDelivery,
  seedWebhookEndpoint,
  seedWebhookOrganization,
} from '../../helpers/webhook-delivery-setup.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const setup = () => {
  const time = createManualClock();
  const logs = captureLines();
  const port = createWebhookEventsPort({
    db: sharedDb(),
    clock: time.clock,
    logger: createLogger({ level: 'info', destination: logs.destination }),
  });
  return { time, logs, port };
};

const deliveriesOf = (endpointId: string) =>
  sharedDb().select().from(webhookDeliveries).where(eq(webhookDeliveries.endpointId, endpointId));

const queuedFor = async (deliveryIds: string[]) => {
  const rows = await sharedDb().select().from(jobs).where(eq(jobs.type, WEBHOOK_DELIVER_JOB));
  return rows.filter(({ payload }) => deliveryIds.includes(String(payload.deliveryId)));
};

describe('webhook event fan-out', () => {
  it('RF-HOOK-02 fan-out creates one delivery per subscribed active endpoint with the same event id and none for unsubscribed or inactive ones', async () => {
    const organizationId = await seedWebhookOrganization(sharedDb());
    const first = await seedWebhookEndpoint(sharedDb(), organizationId, {
      events: ['conversation.created', 'message.created'],
    });
    const second = await seedWebhookEndpoint(sharedDb(), organizationId, {
      events: ['conversation.created'],
    });
    const unsubscribed = await seedWebhookEndpoint(sharedDb(), organizationId, {
      events: ['message.created'],
    });
    const inactive = await seedWebhookEndpoint(sharedDb(), organizationId, {
      events: ['conversation.created'],
      isActive: false,
    });
    const { port, time } = setup();

    await port.emit(organizationId, 'conversation.created', () => ({ conversationId: 'c-1' }));

    const [firstRows, secondRows, unsubscribedRows, inactiveRows] = await Promise.all([
      deliveriesOf(first.id),
      deliveriesOf(second.id),
      deliveriesOf(unsubscribed.id),
      deliveriesOf(inactive.id),
    ]);
    expect(firstRows).toHaveLength(1);
    expect(secondRows).toHaveLength(1);
    expect(unsubscribedRows).toEqual([]);
    expect(inactiveRows).toEqual([]);
    expect(firstRows[0]?.eventId).toMatch(/^evt_[0-9a-f]{32}$/);
    expect(firstRows[0]?.eventId).toBe(secondRows[0]?.eventId);
    expect(firstRows[0]).toMatchObject({
      organizationId,
      eventType: 'conversation.created',
      eventCreatedAt: time.clock(),
      payload: { conversationId: 'c-1' },
      isTest: false,
      attempt: 0,
      maxAttempts: WEBHOOK_DELIVERY.maxAttempts,
      status: 'pending',
    });
  });

  it('RF-HOOK-02 each delivery gets its own webhook.deliver job', async () => {
    const organizationId = await seedWebhookOrganization(sharedDb());
    const first = await seedWebhookEndpoint(sharedDb(), organizationId);
    const second = await seedWebhookEndpoint(sharedDb(), organizationId);
    const { port } = setup();

    await port.emit(organizationId, 'conversation.created', () => ({}));

    const ids = [...(await deliveriesOf(first.id)), ...(await deliveriesOf(second.id))].map(
      ({ id }) => id,
    );
    const queued = await queuedFor(ids);
    expect(queued).toHaveLength(2);
    expect(queued.map(({ payload }) => payload)).toEqual(
      expect.arrayContaining(ids.map((deliveryId) => ({ organizationId, deliveryId }))),
    );
    expect(queued[0]).toMatchObject({
      status: 'queued',
      maxAttempts: WEBHOOK_DELIVERY.maxAttempts,
    });
  });

  it('buildData is not called when nothing subscribes', async () => {
    const organizationId = await seedWebhookOrganization(sharedDb());
    await seedWebhookEndpoint(sharedDb(), organizationId, { events: ['message.created'] });
    const { port } = setup();
    const buildData = vi.fn(() => ({}));

    await port.emit(organizationId, 'conversation.created', buildData);

    expect(buildData).not.toHaveBeenCalled();
  });

  it('SEG-01 an event of organization A is never delivered to organization B endpoints', async () => {
    const organizationA = await seedWebhookOrganization(sharedDb());
    const organizationB = await seedWebhookOrganization(sharedDb());
    await seedWebhookEndpoint(sharedDb(), organizationA);
    const foreign = await seedWebhookEndpoint(sharedDb(), organizationB);
    const { port } = setup();

    await port.emit(organizationA, 'conversation.created', () => ({}));

    expect(await deliveriesOf(foreign.id)).toEqual([]);
  });

  it('an emit failure is logged with the type and organization only and does not throw', async () => {
    const organizationId = await seedWebhookOrganization(sharedDb());
    await seedWebhookEndpoint(sharedDb(), organizationId);
    const { port, logs } = setup();

    await expect(
      port.emit(organizationId, 'conversation.created', () => {
        throw new Error('visitor-private-text');
      }),
    ).resolves.toBeUndefined();

    const output = logs.raw();
    expect(output).toContain(organizationId);
    expect(output).toContain('conversation.created');
    expect(output).not.toContain('visitor-private-text');
  });

  it('each fan-out deletes up to the batch of that endpoint non-pending rows older than 30 days', async () => {
    const organizationId = await seedWebhookOrganization(sharedDb());
    const endpoint = await seedWebhookEndpoint(sharedDb(), organizationId);
    const other = await seedWebhookEndpoint(sharedDb(), organizationId);
    const { port, time } = setup();
    const old = new Date(time.clock().getTime() - WEBHOOK_DELIVERY.logRetentionMs - DAY_MS);
    const oldFinished = await seedWebhookDelivery(sharedDb(), organizationId, endpoint.id, {
      status: 'succeeded',
      createdAt: old,
    });
    const oldPending = await seedWebhookDelivery(sharedDb(), organizationId, endpoint.id, {
      status: 'pending',
      createdAt: old,
    });
    const recent = await seedWebhookDelivery(sharedDb(), organizationId, endpoint.id, {
      status: 'failed',
      createdAt: new Date(time.clock().getTime() - DAY_MS),
    });
    const otherOld = await seedWebhookDelivery(sharedDb(), organizationId, other.id, {
      status: 'failed',
      createdAt: old,
    });

    await port.emit(organizationId, 'conversation.created', () => ({}));

    const remaining = (await deliveriesOf(endpoint.id)).map(({ id }) => id);
    expect(remaining).toContain(oldPending);
    expect(remaining).toContain(recent);
    expect(remaining).not.toContain(oldFinished);
    expect((await deliveriesOf(other.id)).map(({ id }) => id)).not.toContain(otherOld);
  });
});
