import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PAST_DUE_GRACE_MS } from '../../../src/config/billing.js';
import {
  invoiceSubscriptionId,
  planFromSubscription,
  subscriptionSnapshot,
} from '../../../src/modules/billing/plan-state.js';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const STATUSES = [
  'active',
  'trialing',
  'past_due',
  'canceled',
  'unpaid',
  'incomplete_expired',
  'incomplete',
  'paused',
];

describe('planFromSubscription', () => {
  it('RF-BIL-05 active and trialing give pro', () => {
    expect(planFromSubscription('active', null, NOW)).toBe('pro');
    expect(planFromSubscription('trialing', null, NOW)).toBe('pro');
  });

  it('RF-BIL-05 past_due gives pro for 7 days and free afterwards', () => {
    const since = new Date(NOW.getTime() - PAST_DUE_GRACE_MS + 1);
    const atBoundary = new Date(NOW.getTime() - PAST_DUE_GRACE_MS);

    expect(planFromSubscription('past_due', NOW, NOW)).toBe('pro');
    expect(planFromSubscription('past_due', since, NOW)).toBe('pro');
    expect(planFromSubscription('past_due', atBoundary, NOW)).toBe('free');
    expect(planFromSubscription('past_due', new Date(0), NOW)).toBe('free');
  });

  it('RF-BIL-05 canceled, unpaid, incomplete_expired, incomplete and paused give free', () => {
    for (const status of ['canceled', 'unpaid', 'incomplete_expired', 'incomplete', 'paused']) {
      expect(planFromSubscription(status, null, NOW)).toBe('free');
    }
  });

  it('RF-BIL-05 no subscription and unknown statuses give free', () => {
    expect(planFromSubscription(null, null, NOW)).toBe('free');
    expect(planFromSubscription('something_new', null, NOW)).toBe('free');
  });

  it('RF-BIL-05 the plan is pro only for the three pro statuses within their rules', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...STATUSES),
        fc.integer({ min: 0, max: 30 * 24 * 60 * 60 * 1000 }),
        (status, ageMs) => {
          const since = new Date(NOW.getTime() - ageMs);
          const expected =
            status === 'active' ||
            status === 'trialing' ||
            (status === 'past_due' && ageMs < PAST_DUE_GRACE_MS)
              ? 'pro'
              : 'free';

          expect(planFromSubscription(status, since, NOW)).toBe(expected);
        },
      ),
    );
  });
});

describe('subscriptionSnapshot', () => {
  const base = { id: 'sub_1', customer: 'cus_1', status: 'active', cancel_at_period_end: false };

  it('reads the period end from the items, using the earliest one', () => {
    const snapshot = subscriptionSnapshot({
      ...base,
      items: { data: [{ current_period_end: 2_000_000 }, { current_period_end: 1_000_000 }] },
      current_period_end: 3_000_000,
    });

    expect(snapshot).toEqual({
      id: 'sub_1',
      customerId: 'cus_1',
      status: 'active',
      currentPeriodEnd: new Date(1_000_000_000),
      cancelAtPeriodEnd: false,
    });
  });

  it('falls back to the subscription period end when the items have none', () => {
    const snapshot = subscriptionSnapshot({
      ...base,
      items: { data: [] },
      current_period_end: 3_000_000,
    });

    expect(snapshot.currentPeriodEnd).toEqual(new Date(3_000_000_000));
  });

  it('gives a null period end when nothing carries one', () => {
    expect(subscriptionSnapshot(base).currentPeriodEnd).toBeNull();
  });

  it('reads the customer id from an expanded customer and keeps the cancel flag', () => {
    const snapshot = subscriptionSnapshot({
      ...base,
      customer: { id: 'cus_9' },
      cancel_at_period_end: true,
    });

    expect(snapshot).toMatchObject({ customerId: 'cus_9', cancelAtPeriodEnd: true });
  });
});

describe('invoiceSubscriptionId', () => {
  it('reads the subscription from parent.subscription_details', () => {
    const invoice = { parent: { subscription_details: { subscription: 'sub_new' } } };

    expect(invoiceSubscriptionId(invoice)).toBe('sub_new');
  });

  it('reads an expanded subscription object', () => {
    const invoice = { parent: { subscription_details: { subscription: { id: 'sub_obj' } } } };

    expect(invoiceSubscriptionId(invoice)).toBe('sub_obj');
  });

  it('reads the legacy subscription field', () => {
    expect(invoiceSubscriptionId({ subscription: 'sub_legacy' })).toBe('sub_legacy');
  });

  it('prefers the new location and gives null when neither is set', () => {
    const both = {
      parent: { subscription_details: { subscription: 'sub_new' } },
      subscription: 'sub_legacy',
    };

    expect(invoiceSubscriptionId(both)).toBe('sub_new');
    expect(invoiceSubscriptionId({ parent: null })).toBeNull();
    expect(invoiceSubscriptionId({})).toBeNull();
  });
});
