import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import { WEBHOOK_DELIVER_JOB, WEBHOOK_DELIVERY } from '../../../src/config/webhooks.js';
import {
  jobs,
  memberships,
  webhookDeliveries,
  type NewWebhookDelivery,
} from '../../../src/database/schema/index.js';
import type { Transport } from '../../../src/lib/safe-fetch.js';
import { createAuditService } from '../../../src/modules/audit/index.js';
import { createWebhookEventsPort } from '../../../src/modules/webhooks/webhook-dispatch.js';
import { createWebhookDeliveryHandler } from '../../../src/modules/webhooks/webhook-delivery.job.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { buildJobContext } from '../../helpers/job-context.js';
import { captureLines } from '../../helpers/log-capture.js';
import { only } from '../../helpers/rows.js';
import { publicResolver } from '../../helpers/stub-transport.js';
import {
  seedWebhookDelivery,
  seedWebhookEndpoint,
  webhookSecretBox,
} from '../../helpers/webhook-delivery-setup.js';

interface DeliveryBody {
  id: string;
  eventId: string;
  eventType: string;
  isTest: boolean;
  status: string;
  attempt: number;
  maxAttempts: number;
  responseStatus: number | null;
  responseExcerpt: string | null;
  errorCode: string | null;
  durationMs: number | null;
  lastAttemptAt: string | null;
  createdAt: string;
  body: { id: string; type: string; data: Record<string, unknown> };
}

interface PageBody {
  items: DeliveryBody[];
  nextCursor: string | null;
}

interface SingleBody {
  delivery: DeliveryBody;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60 * 1000);

const setup = async () => {
  const app = buildTestApp();
  const owner = await signUp(app);
  const organizationId = owner.body.organization.id;
  const endpoint = await seedWebhookEndpoint(sharedDb(), organizationId);
  return { app, cookie: owner.cookie, organizationId, endpointId: endpoint.id };
};

const deliveriesUrl = (organizationId: string, endpointId: string, query = '') =>
  `/api/orgs/${organizationId}/webhooks/${endpointId}/deliveries${query}`;

const listDeliveries = (
  app: Express,
  cookie: string,
  organizationId: string,
  endpointId: string,
  query = '',
) => request(app).get(deliveriesUrl(organizationId, endpointId, query)).set('Cookie', cookie);

const redeliver = (
  app: Express,
  cookie: string,
  organizationId: string,
  endpointId: string,
  deliveryId: string,
) =>
  request(app)
    .post(`${deliveriesUrl(organizationId, endpointId)}/${deliveryId}/redeliver`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send({});

const sendTest = (app: Express, cookie: string, organizationId: string, endpointId: string) =>
  request(app)
    .post(`/api/orgs/${organizationId}/webhooks/${endpointId}/test`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send({});

const seed = (
  organizationId: string,
  endpointId: string,
  overrides: Partial<NewWebhookDelivery> = {},
) => seedWebhookDelivery(sharedDb(), organizationId, endpointId, overrides);

const storedDelivery = async (id: string) =>
  only(await sharedDb().select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id)));

const jobsFor = async (deliveryId: string) =>
  (await sharedDb().select().from(jobs).where(eq(jobs.type, WEBHOOK_DELIVER_JOB))).filter(
    ({ payload }) => payload.deliveryId === deliveryId,
  );

describe('webhook delivery log', () => {
  it('RF-HOOK-05 the log lists date, event, HTTP status, duration, attempt and the response excerpt newest first', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const older = await seed(organizationId, endpointId, {
      status: 'failed',
      attempt: 7,
      responseStatus: 500,
      responseExcerpt: 'upstream down',
      errorCode: 'HTTP_ERROR',
      durationMs: 80,
      lastAttemptAt: minutesAgo(50),
      createdAt: minutesAgo(60),
    });
    const newer = await seed(organizationId, endpointId, {
      status: 'succeeded',
      attempt: 1,
      responseStatus: 204,
      durationMs: 12,
      lastAttemptAt: minutesAgo(5),
      createdAt: minutesAgo(10),
    });

    const response = await listDeliveries(app, cookie, organizationId, endpointId);

    const body = response.body as PageBody;
    expect(response.status).toBe(200);
    expect(body.items.map(({ id }) => id)).toEqual([newer, older]);
    expect(body.items[1]).toMatchObject({
      eventType: 'conversation.created',
      status: 'failed',
      attempt: 7,
      maxAttempts: 7,
      responseStatus: 500,
      responseExcerpt: 'upstream down',
      errorCode: 'HTTP_ERROR',
      durationMs: 80,
      isTest: false,
    });
    expect(body.nextCursor).toBeNull();
  });

  it('the status filter works', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const failed = await seed(organizationId, endpointId, { status: 'failed' });
    await seed(organizationId, endpointId, { status: 'succeeded' });
    await seed(organizationId, endpointId, { status: 'pending' });

    const response = await listDeliveries(
      app,
      cookie,
      organizationId,
      endpointId,
      '?status=failed',
    );

    expect((response.body as PageBody).items.map(({ id }) => id)).toEqual([failed]);
  });

  it('an unknown status answers VALIDATION_FAILED', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();

    const response = await listDeliveries(
      app,
      cookie,
      organizationId,
      endpointId,
      '?status=unknown',
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('the cursor pages without gaps', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const created: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      created.push(await seed(organizationId, endpointId, { createdAt: minutesAgo(index + 1) }));
    }

    const first = await listDeliveries(app, cookie, organizationId, endpointId, '?limit=2');
    const firstBody = first.body as PageBody;
    const second = await listDeliveries(
      app,
      cookie,
      organizationId,
      endpointId,
      `?limit=2&cursor=${firstBody.nextCursor ?? ''}`,
    );
    const secondBody = second.body as PageBody;
    const third = await listDeliveries(
      app,
      cookie,
      organizationId,
      endpointId,
      `?limit=2&cursor=${secondBody.nextCursor ?? ''}`,
    );
    const thirdBody = third.body as PageBody;

    const seen = [...firstBody.items, ...secondBody.items, ...thirdBody.items].map(({ id }) => id);
    expect(seen).toEqual(created);
    expect(firstBody.nextCursor).not.toBeNull();
    expect(thirdBody.nextCursor).toBeNull();
  });

  it('only lists the deliveries of the requested endpoint', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const other = await seedWebhookEndpoint(sharedDb(), organizationId);
    await seed(organizationId, other.id);
    const own = await seed(organizationId, endpointId);

    const response = await listDeliveries(app, cookie, organizationId, endpointId);

    expect((response.body as PageBody).items.map(({ id }) => id)).toEqual([own]);
  });

  it('PRIV-05 deliveries older than 30 days are not listed and are pruned on the next fan-out', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const stale = await seed(organizationId, endpointId, {
      status: 'succeeded',
      createdAt: new Date(Date.now() - 31 * DAY_MS),
    });
    const recent = await seed(organizationId, endpointId, { status: 'succeeded' });

    const listed = await listDeliveries(app, cookie, organizationId, endpointId);
    await createWebhookEventsPort({
      db: sharedDb(),
      clock: () => new Date(),
      logger: createLogger({ level: 'info', destination: captureLines().destination }),
    }).emit(organizationId, 'conversation.created', () => ({ conversationId: 'c-1' }));

    expect((listed.body as PageBody).items.map(({ id }) => id)).toEqual([recent]);
    expect(
      await sharedDb().select().from(webhookDeliveries).where(eq(webhookDeliveries.id, stale)),
    ).toEqual([]);
  });

  it('PRIV-05 pending rows are never pruned', async () => {
    const { organizationId, endpointId } = await setup();
    const pending = await seed(organizationId, endpointId, {
      status: 'pending',
      createdAt: new Date(Date.now() - 40 * DAY_MS),
    });

    await createWebhookEventsPort({
      db: sharedDb(),
      clock: () => new Date(),
      logger: createLogger({ level: 'info', destination: captureLines().destination }),
    }).emit(organizationId, 'conversation.created', () => ({ conversationId: 'c-1' }));

    expect(await storedDelivery(pending)).toMatchObject({ status: 'pending' });
  });
});

describe('webhook redelivery', () => {
  it('RF-HOOK-05 redeliver creates a new delivery with the same event id', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const original = await seed(organizationId, endpointId, {
      status: 'failed',
      attempt: 7,
      payload: { conversationId: 'c-1' },
    });
    const originalRow = await storedDelivery(original);

    const response = await redeliver(app, cookie, organizationId, endpointId, original);

    const { delivery } = response.body as SingleBody;
    expect(response.status).toBe(202);
    expect(delivery.id).not.toBe(original);
    expect(delivery).toMatchObject({
      eventId: originalRow.eventId,
      eventType: originalRow.eventType,
      status: 'pending',
      attempt: 0,
      maxAttempts: WEBHOOK_DELIVERY.maxAttempts,
      isTest: false,
      body: { id: originalRow.eventId, data: { conversationId: 'c-1' } },
    });
    expect(await jobsFor(delivery.id)).toHaveLength(1);
    expect(await storedDelivery(original)).toMatchObject({ status: 'failed', attempt: 7 });
  });

  it.each(['succeeded', 'failed', 'canceled'] as const)(
    'redelivering a %s delivery is accepted',
    async (status) => {
      const { app, cookie, organizationId, endpointId } = await setup();
      const original = await seed(organizationId, endpointId, { status });

      const response = await redeliver(app, cookie, organizationId, endpointId, original);

      expect(response.status).toBe(202);
    },
  );

  it('redelivering a pending delivery answers INVALID_TRANSITION', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const pending = await seed(organizationId, endpointId, { status: 'pending' });

    const response = await redeliver(app, cookie, organizationId, endpointId, pending);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(await jobsFor(pending)).toEqual([]);
  });

  it('RN-01 a delivery of another endpoint answers NOT_FOUND', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const other = await seedWebhookEndpoint(sharedDb(), organizationId);
    const foreign = await seed(organizationId, other.id, { status: 'failed' });

    const response = await redeliver(app, cookie, organizationId, endpointId, foreign);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RN-01 another organization delivery id under an own endpoint answers NOT_FOUND', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const stranger = await signUp(app);
    const strangerEndpoint = await seedWebhookEndpoint(
      sharedDb(),
      stranger.body.organization.id,
    );
    const foreign = await seed(stranger.body.organization.id, strangerEndpoint.id, {
      status: 'failed',
    });

    const response = await redeliver(app, cookie, organizationId, endpointId, foreign);
    const listing = await listDeliveries(
      app,
      cookie,
      organizationId,
      strangerEndpoint.id,
    );

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(listing.status).toBe(404);
  });
});

describe('webhook test event', () => {
  it('RF-HOOK-05 the test event is delivered once to an inactive endpoint as webhook.test', async () => {
    const { app, cookie, organizationId } = await setup();
    const inactive = await seedWebhookEndpoint(sharedDb(), organizationId, {
      isActive: false,
      events: ['message.created'],
    });
    const sent: string[] = [];
    const transport: Transport = (outgoing) => {
      sent.push(new TextDecoder().decode(outgoing.body));
      return Promise.resolve({
        status: 204,
        headers: {},
        body: (async function* () {
          yield await Promise.resolve(new Uint8Array());
        })(),
        destroy: vi.fn(),
      });
    };
    const handler = createWebhookDeliveryHandler({
      db: sharedDb(),
      clock: () => new Date(),
      logger: createLogger({ level: 'info', destination: captureLines().destination }),
      audit: createAuditService({ clock: () => new Date() }),
      secretBox: webhookSecretBox(),
      allowLoopback: false,
      resolver: publicResolver,
      transport,
    });

    const response = await sendTest(app, cookie, organizationId, inactive.id);
    const { delivery } = response.body as SingleBody;
    await handler(buildJobContext(WEBHOOK_DELIVER_JOB, { organizationId, deliveryId: delivery.id }));

    expect(response.status).toBe(202);
    expect(delivery).toMatchObject({
      eventType: 'webhook.test',
      isTest: true,
      status: 'pending',
      maxAttempts: 1,
      body: { type: 'webhook.test', data: { endpointId: inactive.id } },
    });
    expect(delivery.eventId).toMatch(/^evt_[0-9a-f]{32}$/);
    expect(await jobsFor(delivery.id)).toHaveLength(1);
    expect(await storedDelivery(delivery.id)).toMatchObject({
      status: 'succeeded',
      attempt: 1,
      responseStatus: 204,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toBe(JSON.stringify(delivery.body));
  });

  it('a test event for an unknown endpoint answers NOT_FOUND', async () => {
    const { app, cookie, organizationId } = await setup();

    const response = await sendTest(app, cookie, organizationId, uuidv7());

    expect(response.status).toBe(404);
  });
});

describe('webhook send limits and permissions', () => {
  it('SEG-16 the thirty-first test or redelivery in an hour answers RATE_LIMITED', async () => {
    const { app, cookie, organizationId, endpointId } = await setup();
    const finished = await seed(organizationId, endpointId, { status: 'succeeded' });

    for (let index = 0; index < 15; index += 1) {
      expect((await sendTest(app, cookie, organizationId, endpointId)).status).toBe(202);
      expect((await redeliver(app, cookie, organizationId, endpointId, finished)).status).toBe(
        202,
      );
    }
    const limited = await sendTest(app, cookie, organizationId, endpointId);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(limited.body).toMatchObject({ details: { retryAfterSeconds: expect.any(Number) } });
    const other = await seedWebhookEndpoint(sharedDb(), organizationId);
    expect((await sendTest(app, cookie, organizationId, other.id)).status).toBe(202);
  });

  it('SEG-02 agents get 403', async () => {
    const { app, organizationId, endpointId } = await setup();
    const agent = await signUp(app);
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(organizationId, agent.body.user.id, 'agent'));
    const delivery = await seed(organizationId, endpointId, { status: 'failed' });

    const responses = [
      await listDeliveries(app, agent.cookie, organizationId, endpointId),
      await redeliver(app, agent.cookie, organizationId, endpointId, delivery),
      await sendTest(app, agent.cookie, organizationId, endpointId),
    ];

    expect(responses.map(({ status }) => status)).toEqual([403, 403, 403]);
    expect(responses[0]?.body).toMatchObject({ code: 'FORBIDDEN' });
  });
});
