import { and, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import {
  WEBHOOK_DELIVER_JOB,
  WEBHOOK_DELIVERY,
  WEBHOOK_SIGNATURE,
} from '../../../src/config/webhooks.js';
import { createLogger } from '../../../src/config/logger.js';
import {
  auditEvents,
  webhookDeliveries,
  webhookEndpoints,
  type NewWebhookDelivery,
  type NewWebhookEndpoint,
} from '../../../src/database/schema/index.js';
import { RetryLaterError, type JobContext } from '../../../src/jobs/index.js';
import type { Transport } from '../../../src/lib/safe-fetch.js';
import type { HostResolver } from '../../../src/lib/ssrf-guard.js';
import { createAuditService } from '../../../src/modules/audit/index.js';
import {
  createWebhookDeliveryHandler,
  type WebhookDeliveryDeps,
} from '../../../src/modules/webhooks/webhook-delivery.job.js';
import { verifySignature } from '../../../src/modules/webhooks/webhook-signature.js';
import { sharedDb } from '../../fixtures/app.js';
import { createFakeTimers } from '../../helpers/fake-timers.js';
import { buildJobContext } from '../../helpers/job-context.js';
import { captureLines } from '../../helpers/log-capture.js';
import { only } from '../../helpers/rows.js';
import { PUBLIC_IP, publicResolver } from '../../helpers/stub-transport.js';
import {
  createManualClock,
  seedWebhookDelivery,
  seedWebhookEndpoint,
  seedWebhookOrganization,
  WEBHOOK_TEST_START,
  webhookSecretBox,
} from '../../helpers/webhook-delivery-setup.js';

const encoder = new TextEncoder();

const DAY_MS = 24 * 60 * 60 * 1000;

const START_MS = WEBHOOK_TEST_START.getTime();

interface SentRequest {
  href: string;
  address: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: string;
}

type Reply = { status: number; text?: string } | { failure: Error };

const scripted = (replies: Reply[]) => {
  const sent: SentRequest[] = [];
  const transport: Transport = (request) => {
    sent.push({
      href: request.url.href,
      address: request.address.address,
      method: request.method,
      headers: request.headers,
      body: request.body === undefined ? '' : new TextDecoder().decode(request.body),
    });
    const reply = replies[Math.min(sent.length, replies.length) - 1];
    if (reply === undefined) return Promise.reject(new Error('no reply scripted'));
    if ('failure' in reply) return Promise.reject(reply.failure);
    return Promise.resolve({
      status: reply.status,
      headers: {},
      body: (async function* () {
        yield await Promise.resolve(encoder.encode(reply.text ?? ''));
      })(),
      destroy: vi.fn(),
    });
  };
  return { sent, transport };
};

const setup = (replies: Reply[], overrides: Partial<WebhookDeliveryDeps> = {}) => {
  const time = createManualClock();
  const logs = captureLines();
  const { sent, transport } = scripted(replies);
  const handler = createWebhookDeliveryHandler({
    db: sharedDb(),
    clock: time.clock,
    logger: createLogger({ level: 'info', destination: logs.destination }),
    audit: createAuditService({ clock: time.clock }),
    secretBox: webhookSecretBox(),
    allowLoopback: false,
    resolver: publicResolver,
    transport,
    ...overrides,
  });
  const run = (organizationId: string, deliveryId: string, context: Partial<JobContext> = {}) =>
    handler(buildJobContext(WEBHOOK_DELIVER_JOB, { organizationId, deliveryId }, context));
  return { time, logs, sent, run };
};

const seed = async (
  endpoint: Partial<NewWebhookEndpoint> = {},
  delivery: Partial<NewWebhookDelivery> = {},
) => {
  const organizationId = await seedWebhookOrganization(sharedDb());
  const { id: endpointId, secret } = await seedWebhookEndpoint(
    sharedDb(),
    organizationId,
    endpoint,
  );
  const deliveryId = await seedWebhookDelivery(sharedDb(), organizationId, endpointId, delivery);
  return { organizationId, endpointId, deliveryId, secret };
};

const storedDelivery = async (id: string) =>
  only(await sharedDb().select().from(webhookDeliveries).where(eq(webhookDeliveries.id, id)));

const storedEndpoint = async (id: string) =>
  only(await sharedDb().select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)));

describe('webhook delivery job', () => {
  it('RF-HOOK-02 a delivery sends the signed body with the three Relaybird headers and 2xx marks it succeeded', async () => {
    const { organizationId, deliveryId } = await seed();
    const { run, sent, time } = setup([{ status: 204 }]);

    await run(organizationId, deliveryId);

    const [request] = sent;
    expect(sent).toHaveLength(1);
    expect(request).toMatchObject({
      href: 'https://example.com/hooks',
      address: PUBLIC_IP,
      method: 'POST',
    });
    const delivery = await storedDelivery(deliveryId);
    expect(JSON.parse(request?.body ?? '')).toEqual({
      id: delivery.eventId,
      type: 'conversation.created',
      createdAt: '2026-05-01T12:00:00.000Z',
      organizationId,
      data: delivery.payload,
    });
    expect(request?.headers).toMatchObject({
      'content-type': 'application/json',
      'user-agent': 'Relaybird-Webhooks/1.0',
      [WEBHOOK_SIGNATURE.headers.eventId]: delivery.eventId,
      [WEBHOOK_SIGNATURE.headers.eventType]: 'conversation.created',
    });
    expect(request?.headers[WEBHOOK_SIGNATURE.headers.signature]).toMatch(
      /^t=\d+,v1=[0-9a-f]{64}$/,
    );
    expect(delivery).toMatchObject({
      status: 'succeeded',
      attempt: 1,
      responseStatus: 204,
      errorCode: null,
      nextAttemptAt: null,
      lastAttemptAt: time.clock(),
    });
  });

  it('SEG-15 the receiver can verify the signature with the endpoint secret', async () => {
    const { organizationId, deliveryId, secret } = await seed();
    const { run, sent, time } = setup([{ status: 200 }]);

    await run(organizationId, deliveryId);

    const header = sent[0]?.headers[WEBHOOK_SIGNATURE.headers.signature] ?? '';
    const body = sent[0]?.body ?? '';
    expect(
      verifySignature(header, body, secret, time.clock(), WEBHOOK_SIGNATURE.toleranceSeconds),
    ).toBe(true);
    expect(verifySignature(header, `${body} `, secret, time.clock(), 300)).toBe(false);
  });

  it('SEG-15 the timestamp is fresh on every attempt', async () => {
    const { organizationId, deliveryId } = await seed();
    const { run, sent, time } = setup([{ status: 500 }]);

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);
    time.advance(60_000);
    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    const stamps = sent.map(
      ({ headers }) => headers[WEBHOOK_SIGNATURE.headers.signature]?.split(',')[0],
    );
    expect(stamps).toEqual(['t=1777636800', 't=1777636860']);
  });

  it('RF-HOOK-03 failures are retried after 1 min, 5 min, 30 min, 2 h, 6 h and 12 h and fail after the seventh attempt', async () => {
    const { organizationId, deliveryId } = await seed();
    const { run, time, sent } = setup([{ status: 500, text: 'down' }]);

    for (const [index, delayMs] of WEBHOOK_DELIVERY.retryDelaysMs.entries()) {
      await expect(run(organizationId, deliveryId)).rejects.toMatchObject({ delayMs });
      expect(await storedDelivery(deliveryId)).toMatchObject({
        status: 'pending',
        attempt: index + 1,
        errorCode: 'HTTP_ERROR',
        responseStatus: 500,
        responseExcerpt: 'down',
        nextAttemptAt: new Date(time.clock().getTime() + delayMs),
      });
      time.advance(delayMs);
    }
    await run(organizationId, deliveryId);

    expect(sent).toHaveLength(7);
    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'failed',
      attempt: 7,
      errorCode: 'HTTP_ERROR',
      nextAttemptAt: null,
    });
  });

  it('RF-HOOK-03 a test delivery has one attempt and is not retried', async () => {
    const { organizationId, deliveryId } = await seed({}, { isTest: true, maxAttempts: 1 });
    const { run } = setup([{ status: 500 }]);

    await run(organizationId, deliveryId);

    expect(await storedDelivery(deliveryId)).toMatchObject({ status: 'failed', attempt: 1 });
  });

  it('RF-HOOK-02 a redirect is a failure with REDIRECT_NOT_FOLLOWED and its status', async () => {
    const { organizationId, deliveryId } = await seed();
    const { run, sent } = setup([{ status: 302 }]);

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    expect(sent).toHaveLength(1);
    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'pending',
      errorCode: 'REDIRECT_NOT_FOLLOWED',
      responseStatus: 302,
    });
  });

  it('RF-HOOK-02 a timeout gives TIMEOUT', async () => {
    const { organizationId, deliveryId } = await seed();
    const { timers, fire, scheduledDelays } = createFakeTimers();
    const hang: Transport = () => new Promise(() => undefined);
    const { run } = setup([], { transport: hang, timers });

    const pending = run(organizationId, deliveryId);
    const assertion = expect(pending).rejects.toBeInstanceOf(RetryLaterError);
    await vi.waitFor(() => {
      expect(scheduledDelays()).toEqual([WEBHOOK_DELIVERY.timeoutMs]);
    });
    fire();
    await assertion;

    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'pending',
      errorCode: 'TIMEOUT',
      responseStatus: null,
    });
  });

  it('a network error gives CONNECTION_FAILED', async () => {
    const { organizationId, deliveryId } = await seed();
    const { run } = setup([{ failure: new Error('ECONNREFUSED') }]);

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    expect(await storedDelivery(deliveryId)).toMatchObject({ errorCode: 'CONNECTION_FAILED' });
  });

  it('RF-HOOK-07 an address that became private fails with URL_BLOCKED without retries', async () => {
    const { organizationId, deliveryId } = await seed();
    const privateResolver: HostResolver = () => Promise.resolve(['10.0.0.9']);
    const { run, sent } = setup([{ status: 200 }], { resolver: privateResolver });

    await run(organizationId, deliveryId);

    expect(sent).toEqual([]);
    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'failed',
      attempt: 1,
      errorCode: 'URL_BLOCKED',
      nextAttemptAt: null,
    });
  });

  it('SEG-12 the address is resolved and checked again on every attempt', async () => {
    const { organizationId, deliveryId } = await seed();
    const answers = [[PUBLIC_IP], ['10.0.0.9']];
    const resolver = vi.fn<HostResolver>(() => Promise.resolve(answers.shift() ?? ['10.0.0.9']));
    const { run, sent, time } = setup([{ status: 500 }], { resolver });

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);
    time.advance(60_000);
    await run(organizationId, deliveryId);

    expect(resolver).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);
    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'failed',
      attempt: 2,
      errorCode: 'URL_BLOCKED',
    });
  });

  it.each([
    ['plain http', 'http://hooks.example.com/hook'],
    ['another port', 'https://hooks.example.com:8443/hook'],
    ['credentials', 'https://user:pass@hooks.example.com/hook'],
    ['loopback without the opt-in', 'http://localhost:5678/hook'],
  ])('SEG-12 a stored url with %s is refused at send time', async (_label, url) => {
    const { organizationId, deliveryId } = await seed({ url });
    const { run, sent } = setup([{ status: 200 }]);

    await run(organizationId, deliveryId);

    expect(sent).toEqual([]);
    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'failed',
      errorCode: 'URL_BLOCKED',
    });
  });

  it('SEG-12 loopback is pinned to 127.0.0.1 only with the explicit opt-in', async () => {
    const { organizationId, deliveryId } = await seed({ url: 'http://localhost:5678/hook' });
    const resolver = vi.fn<HostResolver>(() => Promise.resolve(['10.0.0.1']));
    const { run, sent } = setup([{ status: 200 }], { allowLoopback: true, resolver });

    await run(organizationId, deliveryId);

    expect(sent).toMatchObject([{ href: 'http://localhost:5678/hook', address: '127.0.0.1' }]);
    expect(resolver).not.toHaveBeenCalled();
    expect(await storedDelivery(deliveryId)).toMatchObject({ status: 'succeeded' });
  });

  it('the response excerpt is cut at 1,024 bytes on a character boundary and loses control characters', async () => {
    const { organizationId, deliveryId } = await seed();
    const text = `ok${String.fromCharCode(0, 7)}x${'€'.repeat(400)}`;
    const { run } = setup([{ status: 500, text }]);

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    const { responseExcerpt } = await storedDelivery(deliveryId);
    expect(Buffer.byteLength(responseExcerpt ?? '')).toBeLessThanOrEqual(1024);
    expect(responseExcerpt).toBe(`okx${'€'.repeat(339)}`);
  });

  it('RF-HOOK-04 the first failure starts failing_since and does not disable the endpoint', async () => {
    const { organizationId, endpointId, deliveryId } = await seed();
    const { run, time } = setup([{ status: 500 }]);

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    expect(await storedEndpoint(endpointId)).toMatchObject({
      isActive: true,
      failingSince: time.clock(),
    });
  });

  it('RF-HOOK-04 an endpoint failing for 3 days is disabled, audited and its pending deliveries canceled', async () => {
    const failingSince = new Date(START_MS - 3 * DAY_MS);
    const { organizationId, endpointId, deliveryId } = await seed({ failingSince });
    const otherPending = await seedWebhookDelivery(sharedDb(), organizationId, endpointId);
    const { run } = setup([{ status: 500 }]);

    await run(organizationId, deliveryId);

    expect(await storedEndpoint(endpointId)).toMatchObject({
      isActive: false,
      disabledReason: 'failing',
      failingSince,
    });
    expect(await storedDelivery(otherPending)).toMatchObject({
      status: 'canceled',
      nextAttemptAt: null,
    });
    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'canceled',
      errorCode: 'HTTP_ERROR',
    });
    const [audit] = await sharedDb()
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, organizationId),
          eq(auditEvents.type, 'webhook.disabled'),
        ),
      );
    expect(audit).toMatchObject({
      actorUserId: null,
      targetType: 'webhook',
      targetId: endpointId,
      metadata: { reason: 'failing' },
    });
  });

  it('RF-HOOK-04 an endpoint failing for less than 3 days stays active', async () => {
    const failingSince = new Date(START_MS - 3 * DAY_MS + 1);
    const { organizationId, endpointId, deliveryId } = await seed({ failingSince });
    const { run } = setup([{ status: 500 }]);

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    expect(await storedEndpoint(endpointId)).toMatchObject({ isActive: true, failingSince });
  });

  it('RF-HOOK-04 a success resets failing_since', async () => {
    const failingSince = new Date(START_MS - DAY_MS);
    const { organizationId, endpointId, deliveryId } = await seed({ failingSince });
    const { run } = setup([{ status: 200 }]);

    await run(organizationId, deliveryId);

    expect(await storedEndpoint(endpointId)).toMatchObject({ isActive: true, failingSince: null });
  });

  it('RF-HOOK-04 a failing test delivery never changes failing_since', async () => {
    const { organizationId, endpointId, deliveryId } = await seed(
      {},
      { isTest: true, maxAttempts: 1 },
    );
    const { run } = setup([{ status: 500 }]);

    await run(organizationId, deliveryId);

    expect(await storedEndpoint(endpointId)).toMatchObject({ isActive: true, failingSince: null });
  });

  it('RN-22 a delivery job that runs again after success sends nothing', async () => {
    const { organizationId, deliveryId } = await seed();
    const { run, sent } = setup([{ status: 200 }]);

    await run(organizationId, deliveryId);
    await run(organizationId, deliveryId);

    expect(sent).toHaveLength(1);
    expect(await storedDelivery(deliveryId)).toMatchObject({ status: 'succeeded', attempt: 1 });
  });

  it('a delivery for an inactive endpoint ends canceled', async () => {
    const { organizationId, deliveryId } = await seed({ isActive: false });
    const { run, sent } = setup([{ status: 200 }]);

    await run(organizationId, deliveryId);

    expect(sent).toEqual([]);
    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'canceled',
      attempt: 0,
      nextAttemptAt: null,
    });
  });

  it('a delivery for a deleted endpoint sends nothing', async () => {
    const { organizationId, endpointId, deliveryId } = await seed();
    await sharedDb().delete(webhookEndpoints).where(eq(webhookEndpoints.id, endpointId));
    const { run, sent } = setup([{ status: 200 }]);

    await run(organizationId, deliveryId);

    expect(sent).toEqual([]);
  });

  it('RF-HOOK-02 a test delivery is sent even when the endpoint is inactive', async () => {
    const { organizationId, deliveryId } = await seed(
      { isActive: false },
      { isTest: true, maxAttempts: 1, eventType: 'webhook.test' },
    );
    const { run, sent } = setup([{ status: 200 }]);

    await run(organizationId, deliveryId);

    expect(sent).toHaveLength(1);
    expect(await storedDelivery(deliveryId)).toMatchObject({ status: 'succeeded' });
  });

  it('SEG-01 a job of another organization cannot send a delivery', async () => {
    const { deliveryId } = await seed();
    const otherOrganizationId = await seedWebhookOrganization(sharedDb());
    const { run, sent } = setup([{ status: 200 }]);

    await run(otherOrganizationId, deliveryId);

    expect(sent).toEqual([]);
    expect(await storedDelivery(deliveryId)).toMatchObject({ status: 'pending', attempt: 0 });
  });

  it('SEG-18 logs carry ids, status and error codes and never the url, body, excerpt or secret', async () => {
    const { organizationId, endpointId, deliveryId, secret } = await seed(
      { url: 'https://private-receiver.example.com/secret-path' },
      { payload: { note: 'PAYLOAD-MARKER' } },
    );
    const { run, logs } = setup([{ status: 500, text: 'EXCERPT-MARKER' }]);

    await expect(run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    const output = logs.raw();
    expect(output).toContain(deliveryId);
    expect(output).toContain(endpointId);
    expect(output).toContain('HTTP_ERROR');
    for (const hidden of [
      'private-receiver',
      'secret-path',
      'PAYLOAD-MARKER',
      'EXCERPT-MARKER',
      secret,
      'whsec_',
    ]) {
      expect(output).not.toContain(hidden);
    }
  });
});

describe('webhook delivery job concurrency', () => {
  const duringAttempt = (side: () => Promise<void>): Transport => {
    const { transport } = scripted([{ status: 500 }]);
    return async (request) => {
      await side();
      return transport(request);
    };
  };

  const auditsOf = async (organizationId: string) =>
    sharedDb()
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, organizationId),
          eq(auditEvents.type, 'webhook.disabled'),
        ),
      );

  it('RF-HOOK-04 a success that lands during a failing attempt is not undone by a stale read', async () => {
    const failingSince = new Date(START_MS - DAY_MS);
    const { organizationId, endpointId, deliveryId } = await seed({ failingSince });
    const other = await seedWebhookDelivery(sharedDb(), organizationId, endpointId);
    const succeeding = setup([{ status: 200 }]);
    const failing = setup([], {
      transport: duringAttempt(() => succeeding.run(organizationId, other)),
    });

    await expect(failing.run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    expect(await storedDelivery(other)).toMatchObject({ status: 'succeeded' });
    expect(await storedEndpoint(endpointId)).toMatchObject({
      isActive: true,
      failingSince: failing.time.clock(),
    });
  });

  it('RF-HOOK-04 a reactivation during an attempt is not disabled again from a stale read', async () => {
    const failingSince = new Date(START_MS - 3 * DAY_MS);
    const { organizationId, endpointId, deliveryId } = await seed({ failingSince });
    const failing = setup([], {
      transport: duringAttempt(async () => {
        await sharedDb()
          .update(webhookEndpoints)
          .set({ isActive: true, disabledReason: null, failingSince: null })
          .where(eq(webhookEndpoints.id, endpointId));
      }),
    });

    await expect(failing.run(organizationId, deliveryId)).rejects.toBeInstanceOf(RetryLaterError);

    expect(await storedEndpoint(endpointId)).toMatchObject({
      isActive: true,
      disabledReason: null,
      failingSince: failing.time.clock(),
    });
    expect(await auditsOf(organizationId)).toEqual([]);
  });

  it('RF-HOOK-04 two attempts that both cross the 3 day line disable the endpoint and audit once', async () => {
    const failingSince = new Date(START_MS - 3 * DAY_MS);
    const { organizationId, endpointId, deliveryId } = await seed({ failingSince });
    const other = await seedWebhookDelivery(sharedDb(), organizationId, endpointId);
    const second = setup([{ status: 500 }]);
    const first = setup([], {
      transport: duringAttempt(() => second.run(organizationId, other)),
    });

    await first.run(organizationId, deliveryId);

    expect(await storedEndpoint(endpointId)).toMatchObject({
      isActive: false,
      disabledReason: 'failing',
    });
    expect(await auditsOf(organizationId)).toHaveLength(1);
  });

  it('an attempt never overwrites a delivery canceled while it was in flight', async () => {
    const { organizationId, endpointId, deliveryId } = await seed();
    const failing = setup([], {
      transport: duringAttempt(async () => {
        await sharedDb()
          .update(webhookDeliveries)
          .set({ status: 'canceled' })
          .where(eq(webhookDeliveries.id, deliveryId));
      }),
    });

    await failing.run(organizationId, deliveryId);

    expect(await storedDelivery(deliveryId)).toMatchObject({ status: 'canceled', attempt: 0 });
    expect(await storedEndpoint(endpointId)).toMatchObject({ failingSince: null });
  });
});

describe('webhook delivery job unexpected errors', () => {
  const seedBrokenSecret = () => seed({ secretEncrypted: 'v1.broken.broken.broken' });

  it('a secret that cannot be opened leaves the delivery pending until the final attempt', async () => {
    const { organizationId, deliveryId } = await seedBrokenSecret();
    const { run, sent } = setup([{ status: 200 }]);

    await expect(run(organizationId, deliveryId)).rejects.toThrow();

    expect(sent).toEqual([]);
    expect(await storedDelivery(deliveryId)).toMatchObject({ status: 'pending', attempt: 0 });
  });

  it('a delivery never stays pending after the job exhausts its attempts', async () => {
    const { organizationId, deliveryId } = await seedBrokenSecret();
    const { run } = setup([{ status: 200 }]);

    await expect(run(organizationId, deliveryId, { isFinalAttempt: true })).rejects.toThrow();

    expect(await storedDelivery(deliveryId)).toMatchObject({
      status: 'failed',
      errorCode: 'CONNECTION_FAILED',
      nextAttemptAt: null,
    });
  });
});
