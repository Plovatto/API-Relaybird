import type { SubscriptionSnapshot } from '../../src/modules/billing/plan-state.js';
import {
  constructStripeEvent,
  type BillingUnavailableError,
  type CheckoutSessionInput,
  type InvoicePage,
  type InvoiceSummary,
  type StripeGateway,
} from '../../src/modules/billing/stripe-gateway.js';

export interface FakeStripeCall {
  method: Exclude<keyof StripeGateway, 'constructEvent'>;
  input: unknown;
}

export class FakeStripeGateway implements StripeGateway {
  readonly calls: FakeStripeCall[] = [];
  readonly subscriptions = new Map<string, SubscriptionSnapshot>();
  invoices: InvoiceSummary[] = [];
  failure: BillingUnavailableError | null = null;
  private readonly customers = new Map<string, string>();

  private record<T>(method: FakeStripeCall['method'], input: unknown, result: () => T): T {
    this.calls.push({ method, input });
    if (this.failure !== null) throw this.failure;
    return result();
  }

  createCustomer(input: { organizationId: string; name: string }): Promise<{ id: string }> {
    return this.settle(() =>
      this.record('createCustomer', input, () => {
        const id =
          this.customers.get(input.organizationId) ?? `cus_fake_${String(this.customers.size + 1)}`;
        this.customers.set(input.organizationId, id);
        return { id };
      }),
    );
  }

  createCheckoutSession(input: CheckoutSessionInput): Promise<{ url: string }> {
    return this.settle(() =>
      this.record('createCheckoutSession', input, () => ({
        url: `https://checkout.stripe.test/${input.customerId}`,
      })),
    );
  }

  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    return this.settle(() =>
      this.record('createPortalSession', input, () => ({
        url: `https://portal.stripe.test/${input.customerId}`,
      })),
    );
  }

  retrieveSubscription(subscriptionId: string): Promise<SubscriptionSnapshot | null> {
    return this.settle(() =>
      this.record(
        'retrieveSubscription',
        subscriptionId,
        () => this.subscriptions.get(subscriptionId) ?? null,
      ),
    );
  }

  cancelSubscription(subscriptionId: string): Promise<'canceled' | 'not_found'> {
    return this.settle(() =>
      this.record('cancelSubscription', subscriptionId, () =>
        this.subscriptions.delete(subscriptionId) ? ('canceled' as const) : ('not_found' as const),
      ),
    );
  }

  listInvoices(input: {
    customerId: string;
    limit: number;
    startingAfter?: string;
  }): Promise<InvoicePage> {
    return this.settle(() =>
      this.record('listInvoices', input, () => {
        const start =
          input.startingAfter === undefined
            ? 0
            : this.invoices.findIndex((invoice) => invoice.id === input.startingAfter) + 1;
        const items = this.invoices.slice(start, start + input.limit);
        return { items, hasMore: start + input.limit < this.invoices.length };
      }),
    );
  }

  constructEvent = constructStripeEvent;

  private settle<T>(run: () => T): Promise<T> {
    try {
      return Promise.resolve(run());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('fake gateway failure'));
    }
  }
}
