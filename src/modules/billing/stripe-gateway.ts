import Stripe from 'stripe';
import { STRIPE_MAX_NETWORK_RETRIES, STRIPE_REQUEST_TIMEOUT_MS } from '../../config/billing.js';
import { AppError } from '../../lib/app-error.js';
import { billingMessages } from './billing.messages.js';
import { subscriptionSnapshot, type SubscriptionSnapshot } from './plan-state.js';

export type CheckoutLocale = 'pt-BR' | 'en';

export interface CheckoutSessionInput {
  organizationId: string;
  customerId: string;
  priceId: string;
  locale: CheckoutLocale;
  successUrl: string;
  cancelUrl: string;
}

export interface InvoiceSummary {
  id: string;
  number: string | null;
  createdAt: Date;
  total: number;
  currency: string;
  status: string | null;
  hostedInvoiceUrl: string | null;
}

export interface InvoicePage {
  items: InvoiceSummary[];
  hasMore: boolean;
}

export interface StripeGateway {
  createCustomer(input: { organizationId: string; name: string }): Promise<{ id: string }>;
  createCheckoutSession(input: CheckoutSessionInput): Promise<{ url: string }>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  retrieveSubscription(subscriptionId: string): Promise<SubscriptionSnapshot | null>;
  cancelSubscription(subscriptionId: string): Promise<'canceled' | 'not_found'>;
  listInvoices(input: {
    customerId: string;
    limit: number;
    startingAfter?: string;
  }): Promise<InvoicePage>;
  constructEvent(payload: Buffer | string, signature: string, secret: string): Stripe.Event;
}

export interface StripeGatewayConfig {
  STRIPE_SECRET_KEY: string;
  STRIPE_API_BASE_URL?: string | undefined;
}

export class BillingUnavailableError extends AppError {
  readonly stripeType: string | undefined;
  readonly stripeCode: string | undefined;
  readonly stripeRequestId: string | undefined;

  constructor(cause?: unknown) {
    super(503, 'BILLING_UNAVAILABLE', billingMessages.BILLING_UNAVAILABLE);
    this.name = 'BillingUnavailableError';
    const stripeError = cause instanceof Stripe.errors.StripeError ? cause : undefined;
    this.stripeType = stripeError?.type;
    this.stripeCode = stripeError?.code;
    this.stripeRequestId = stripeError?.requestId;
  }
}

export const constructStripeEvent = (
  payload: Buffer | string,
  signature: string,
  secret: string,
): Stripe.Event => Stripe.webhooks.constructEvent(payload, signature, secret);

const clientOptions = (config: StripeGatewayConfig): Stripe.StripeConfig => {
  const base = {
    maxNetworkRetries: STRIPE_MAX_NETWORK_RETRIES,
    timeout: STRIPE_REQUEST_TIMEOUT_MS,
    telemetry: false,
  };
  if (config.STRIPE_API_BASE_URL === undefined) return base;
  const url = new URL(config.STRIPE_API_BASE_URL);
  const protocol: 'http' | 'https' = url.protocol === 'http:' ? 'http' : 'https';
  const port = url.port === '' ? (protocol === 'http' ? 80 : 443) : Number(url.port);
  return { ...base, host: url.hostname, port, protocol };
};

const isNotFound = (error: unknown): boolean =>
  error instanceof Stripe.errors.StripeError &&
  (error.statusCode === 404 || error.code === 'resource_missing');

const guarded = async <T>(call: () => Promise<T>): Promise<T> => {
  try {
    return await call();
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) throw new BillingUnavailableError(error);
    throw error;
  }
};

const urlOrUnavailable = (url: string | null): { url: string } => {
  if (url === null) throw new BillingUnavailableError();
  return { url };
};

export const createStripeGateway = (config: StripeGatewayConfig): StripeGateway => {
  const stripe = new Stripe(config.STRIPE_SECRET_KEY, clientOptions(config));
  return {
    createCustomer: ({ organizationId, name }) =>
      guarded(async () => {
        const customer = await stripe.customers.create(
          { name, metadata: { organizationId } },
          { idempotencyKey: `customer-${organizationId}` },
        );
        return { id: customer.id };
      }),
    createCheckoutSession: (input) =>
      guarded(async () => {
        const metadata = { organizationId: input.organizationId };
        const session = await stripe.checkout.sessions.create({
          mode: 'subscription',
          customer: input.customerId,
          client_reference_id: input.organizationId,
          line_items: [{ price: input.priceId, quantity: 1 }],
          metadata,
          subscription_data: { metadata },
          locale: input.locale,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
        });
        return urlOrUnavailable(session.url);
      }),
    createPortalSession: ({ customerId, returnUrl }) =>
      guarded(async () => {
        const session = await stripe.billingPortal.sessions.create({
          customer: customerId,
          return_url: returnUrl,
        });
        return urlOrUnavailable(session.url);
      }),
    retrieveSubscription: (subscriptionId) =>
      guarded(async () => {
        try {
          return subscriptionSnapshot(await stripe.subscriptions.retrieve(subscriptionId));
        } catch (error) {
          if (isNotFound(error)) return null;
          throw error;
        }
      }),
    cancelSubscription: (subscriptionId) =>
      guarded(async () => {
        try {
          await stripe.subscriptions.cancel(subscriptionId);
          return 'canceled' as const;
        } catch (error) {
          if (isNotFound(error)) return 'not_found' as const;
          throw error;
        }
      }),
    listInvoices: ({ customerId, limit, startingAfter }) =>
      guarded(async () => {
        const page = await stripe.invoices.list({
          customer: customerId,
          limit,
          ...(startingAfter === undefined ? {} : { starting_after: startingAfter }),
        });
        return {
          hasMore: page.has_more,
          items: page.data.map((invoice) => ({
            id: invoice.id,
            number: invoice.number,
            createdAt: new Date(invoice.created * 1000),
            total: invoice.total,
            currency: invoice.currency,
            status: invoice.status,
            hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
          })),
        };
      }),
    constructEvent: constructStripeEvent,
  };
};
