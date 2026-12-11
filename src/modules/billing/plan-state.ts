import { PAST_DUE_GRACE_MS } from '../../config/billing.js';
import type { Plan } from '../../database/schema/index.js';

export interface SubscriptionSnapshot {
  id: string;
  customerId: string;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

interface IdReference {
  id: string;
}

interface SubscriptionLike {
  id: string;
  customer: string | IdReference;
  status: string;
  cancel_at_period_end: boolean;
  items?: { data: { current_period_end?: number }[] };
  current_period_end?: number;
}

interface InvoiceLike {
  parent?: { subscription_details?: { subscription?: string | IdReference | null } | null } | null;
  subscription?: string | IdReference | null;
}

const idOf = (reference: string | IdReference | null | undefined): string | null => {
  if (reference === null || reference === undefined) return null;
  return typeof reference === 'string' ? reference : reference.id;
};

const fromSeconds = (seconds: number): Date => new Date(seconds * 1000);

const periodEndOf = (subscription: SubscriptionLike): Date | null => {
  const itemEnds = (subscription.items?.data ?? [])
    .map((item) => item.current_period_end)
    .filter((end): end is number => end !== undefined);
  if (itemEnds.length > 0) return fromSeconds(Math.min(...itemEnds));
  return subscription.current_period_end === undefined
    ? null
    : fromSeconds(subscription.current_period_end);
};

export const subscriptionSnapshot = (subscription: SubscriptionLike): SubscriptionSnapshot => ({
  id: subscription.id,
  customerId: idOf(subscription.customer) ?? '',
  status: subscription.status,
  currentPeriodEnd: periodEndOf(subscription),
  cancelAtPeriodEnd: subscription.cancel_at_period_end,
});

export const invoiceSubscriptionId = (invoice: InvoiceLike): string | null =>
  idOf(invoice.parent?.subscription_details?.subscription) ?? idOf(invoice.subscription);

export const planFromSubscription = (
  status: string | null,
  pastDueSince: Date | null,
  now: Date,
): Plan => {
  if (status === 'active' || status === 'trialing') return 'pro';
  if (status === 'past_due') {
    const since = pastDueSince ?? now;
    return now.getTime() < since.getTime() + PAST_DUE_GRACE_MS ? 'pro' : 'free';
  }
  return 'free';
};
