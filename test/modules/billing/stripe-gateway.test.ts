import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BillingUnavailableError,
  createStripeGateway,
  type StripeGateway,
} from '../../../src/modules/billing/stripe-gateway.js';
import { FakeStripeGateway } from '../../helpers/fake-stripe-gateway.js';

interface StubReply {
  status: number;
  body: unknown;
}

interface StubRequest {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage['headers'];
}

const SECRET_KEY = 'sk_test_gateway';
const WEBHOOK_SECRET = 'whsec_gateway';

let server: Server;
let baseUrl: string;
let received: StubRequest[] = [];
let reply: StubReply = { status: 200, body: {} };

const stripeError = (message: string, code?: string): StubReply => ({
  status: code === 'resource_missing' ? 404 : 401,
  body: { error: { type: 'invalid_request_error', message, ...(code ? { code } : {}) } },
});

const listen = async (target: Server): Promise<string> => {
  await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${String((target.address() as AddressInfo).port)}`;
};

const close = (target: Server): Promise<void> =>
  new Promise<void>((resolve) => {
    target.close(() => {
      resolve();
    });
  });

const gatewayFor = (url: string | undefined = baseUrl): StripeGateway =>
  createStripeGateway({ STRIPE_SECRET_KEY: SECRET_KEY, STRIPE_API_BASE_URL: url });

beforeAll(async () => {
  server = createServer((req, res) => {
    received.push({ method: req.method, url: req.url, headers: req.headers });
    req.resume();
    req.on('end', () => {
      res.writeHead(reply.status, {
        'content-type': 'application/json',
        'request-id': 'req_stub',
      });
      res.end(JSON.stringify(reply.body));
    });
  });
  baseUrl = await listen(server);
});

afterAll(async () => {
  await close(server);
});

beforeEach(() => {
  received = [];
  reply = { status: 200, body: {} };
});

describe('createStripeGateway', () => {
  it('sends requests to STRIPE_API_BASE_URL with the key and an idempotency key', async () => {
    reply = { status: 200, body: { id: 'cus_1', object: 'customer' } };

    const customer = await gatewayFor().createCustomer({ organizationId: 'org-1', name: 'Acme' });

    expect(customer).toEqual({ id: 'cus_1' });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      method: 'POST',
      url: '/v1/customers',
      headers: { authorization: `Bearer ${SECRET_KEY}`, 'idempotency-key': 'customer-org-1' },
    });
  });

  it('maps a Stripe error to BILLING_UNAVAILABLE carrying only type, code and request id', async () => {
    reply = stripeError('Invalid API Key provided: sk_test_gateway');

    const failure = await gatewayFor()
      .createPortalSession({ customerId: 'cus_1', returnUrl: 'http://localhost:3000' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BillingUnavailableError);
    expect(failure).toMatchObject({
      status: 503,
      code: 'BILLING_UNAVAILABLE',
      stripeRequestId: 'req_stub',
    });
    expect(JSON.stringify((failure as BillingUnavailableError).localizedMessage)).not.toContain(
      SECRET_KEY,
    );
  });

  it('maps an unreachable Stripe to BILLING_UNAVAILABLE', async () => {
    const closed = createServer();
    const url = await listen(closed);
    await close(closed);

    await expect(
      gatewayFor(url).listInvoices({ customerId: 'cus_1', limit: 5 }),
    ).rejects.toBeInstanceOf(BillingUnavailableError);
  });

  it('creates a checkout session and returns its url', async () => {
    reply = { status: 200, body: { id: 'cs_1', object: 'checkout.session', url: 'https://c/1' } };

    const session = await gatewayFor().createCheckoutSession({
      organizationId: 'org-1',
      customerId: 'cus_1',
      priceId: 'price_1',
      locale: 'pt-BR',
      successUrl: 'http://localhost:3000/ok',
      cancelUrl: 'http://localhost:3000/no',
    });

    expect(session).toEqual({ url: 'https://c/1' });
    expect(received[0]).toMatchObject({ method: 'POST', url: '/v1/checkout/sessions' });
  });

  it('answers BILLING_UNAVAILABLE when Stripe returns a session without a url', async () => {
    reply = { status: 200, body: { id: 'cs_1', object: 'checkout.session', url: null } };

    await expect(
      gatewayFor().createCheckoutSession({
        organizationId: 'org-1',
        customerId: 'cus_1',
        priceId: 'price_1',
        locale: 'en',
        successUrl: 'http://localhost:3000/ok',
        cancelUrl: 'http://localhost:3000/no',
      }),
    ).rejects.toBeInstanceOf(BillingUnavailableError);
  });

  it('retrieves a subscription as a snapshot reading the period end from its items', async () => {
    reply = {
      status: 200,
      body: {
        id: 'sub_1',
        object: 'subscription',
        customer: 'cus_1',
        status: 'active',
        cancel_at_period_end: true,
        items: { object: 'list', data: [{ id: 'si_1', current_period_end: 1_900_000_000 }] },
      },
    };

    const snapshot = await gatewayFor().retrieveSubscription('sub_1');

    expect(snapshot).toEqual({
      id: 'sub_1',
      customerId: 'cus_1',
      status: 'active',
      currentPeriodEnd: new Date(1_900_000_000_000),
      cancelAtPeriodEnd: true,
    });
  });

  it('treats a missing subscription as a not-found result', async () => {
    reply = stripeError('No such subscription', 'resource_missing');

    await expect(gatewayFor().retrieveSubscription('sub_gone')).resolves.toBeNull();
    await expect(gatewayFor().cancelSubscription('sub_gone')).resolves.toBe('not_found');
  });

  it('cancels a subscription', async () => {
    reply = { status: 200, body: { id: 'sub_1', object: 'subscription', status: 'canceled' } };

    await expect(gatewayFor().cancelSubscription('sub_1')).resolves.toBe('canceled');
    expect(received[0]).toMatchObject({ method: 'DELETE', url: '/v1/subscriptions/sub_1' });
  });

  it('lists invoices passing the cursor and mapping the fields', async () => {
    reply = {
      status: 200,
      body: {
        object: 'list',
        has_more: true,
        data: [
          {
            id: 'in_1',
            object: 'invoice',
            number: 'A-0001',
            created: 1_800_000_000,
            total: 1900,
            currency: 'usd',
            status: 'paid',
            hosted_invoice_url: 'https://invoice.stripe.test/in_1',
          },
        ],
      },
    };

    const page = await gatewayFor().listInvoices({
      customerId: 'cus_1',
      limit: 10,
      startingAfter: 'in_0',
    });

    expect(page).toEqual({
      hasMore: true,
      items: [
        {
          id: 'in_1',
          number: 'A-0001',
          createdAt: new Date(1_800_000_000_000),
          total: 1900,
          currency: 'usd',
          status: 'paid',
          hostedInvoiceUrl: 'https://invoice.stripe.test/in_1',
        },
      ],
    });
    expect(received[0]?.url).toContain('customer=cus_1');
    expect(received[0]?.url).toContain('starting_after=in_0');
    expect(received[0]?.url).toContain('limit=10');
  });
});

describe.each([
  ['the Stripe gateway', (): StripeGateway => gatewayFor()],
  ['the fake gateway', (): StripeGateway => new FakeStripeGateway()],
])('constructEvent of %s', (_name, build) => {
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'ping' });

  it('SEG-14 accepts a payload signed with the webhook secret', () => {
    const header = Stripe.webhooks.generateTestHeaderString({
      payload,
      secret: WEBHOOK_SECRET,
    });

    expect(build().constructEvent(Buffer.from(payload), header, WEBHOOK_SECRET)).toMatchObject({
      id: 'evt_1',
    });
  });

  it('SEG-14 refuses a wrong secret and a tampered payload', () => {
    const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' });

    expect(() => build().constructEvent(payload, header, WEBHOOK_SECRET)).toThrow(
      Stripe.errors.StripeSignatureVerificationError,
    );
    expect(() => build().constructEvent(`${payload} `, header, 'whsec_other')).toThrow(
      Stripe.errors.StripeSignatureVerificationError,
    );
  });
});

describe('FakeStripeGateway', () => {
  it('reuses the customer of an organization and records its calls', async () => {
    const fake = new FakeStripeGateway();

    const first = await fake.createCustomer({ organizationId: 'org-1', name: 'Acme' });
    const again = await fake.createCustomer({ organizationId: 'org-1', name: 'Acme' });

    expect(again).toEqual(first);
    expect(fake.calls.map((call) => call.method)).toEqual(['createCustomer', 'createCustomer']);
  });

  it('fails every call with the configured failure', async () => {
    const fake = new FakeStripeGateway();
    fake.failure = new BillingUnavailableError();

    await expect(fake.listInvoices({ customerId: 'cus_1', limit: 1 })).rejects.toBe(fake.failure);
  });

  it('pages invoices and cancels stored subscriptions', async () => {
    const fake = new FakeStripeGateway();
    const invoice = (id: string): FakeStripeGateway['invoices'][number] => ({
      id,
      number: null,
      createdAt: new Date(0),
      total: 0,
      currency: 'usd',
      status: 'paid',
      hostedInvoiceUrl: null,
    });
    fake.invoices = [invoice('in_1'), invoice('in_2'), invoice('in_3')];
    fake.subscriptions.set('sub_1', {
      id: 'sub_1',
      customerId: 'cus_1',
      status: 'active',
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    });

    const first = await fake.listInvoices({ customerId: 'cus_1', limit: 2 });
    const second = await fake.listInvoices({
      customerId: 'cus_1',
      limit: 2,
      startingAfter: 'in_2',
    });

    expect(first.items.map((item) => item.id)).toEqual(['in_1', 'in_2']);
    expect(first.hasMore).toBe(true);
    expect(second.items.map((item) => item.id)).toEqual(['in_3']);
    expect(second.hasMore).toBe(false);
    await expect(fake.cancelSubscription('sub_1')).resolves.toBe('canceled');
    await expect(fake.retrieveSubscription('sub_1')).resolves.toBeNull();
  });
});
