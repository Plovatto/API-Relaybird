import { describe, expect, it } from 'vitest';
import {
  buildBillingOverview,
  usageLevel,
  type BillingOrganization,
  type BillingUsage,
} from '../../../src/modules/billing/billing-overview.js';

const now = new Date('2026-05-10T12:00:00Z');

const freeOrganization: BillingOrganization = {
  plan: 'free',
  planStatus: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  pastDueSince: null,
  retentionGraceUntil: null,
};

const emptyUsage: BillingUsage = {
  aiReplies: { used: 0, limit: 100, period: '2026-05' },
  documents: 0,
  storageBytes: 0,
  chunks: 0,
  members: 1,
  webhookEndpoints: 0,
};

const overviewOf = (organization: Partial<BillingOrganization>, billingConfigured = true) =>
  buildBillingOverview({
    organization: { ...freeOrganization, ...organization },
    usage: emptyUsage,
    billingConfigured,
    now,
  });

describe('usageLevel', () => {
  it.each([
    [79, 'ok'],
    [80, 'warning'],
    [99, 'warning'],
    [100, 'exceeded'],
    [101, 'exceeded'],
  ] as const)('RF-BIL-06 aiReplies level for %i of 100 is %s', (used, level) => {
    expect(usageLevel(used, 100)).toBe(level);
  });
});

describe('buildBillingOverview', () => {
  it('RF-BIL-06 lists both plans with their prices and limits', () => {
    expect(overviewOf({}).plans).toMatchObject([
      { id: 'free', priceUsdMonthly: 0, limits: { documents: 5 } },
      { id: 'pro', priceUsdMonthly: 19, limits: { documents: 100 } },
    ]);
  });

  it('RF-BIL-06 reports the limits of the current plan', () => {
    expect(overviewOf({ plan: 'pro' }).usage.members).toEqual({ used: 1, limit: 10 });
  });

  it('RF-BIL-06 testMode is always true and billingConfigured follows the input', () => {
    expect(overviewOf({}, false)).toMatchObject({ testMode: true, billingConfigured: false });
    expect(overviewOf({}, true)).toMatchObject({ testMode: true, billingConfigured: true });
  });

  it('RF-BIL-06 has no subscription without a plan status', () => {
    expect(overviewOf({}).subscription).toBeNull();
  });

  it('RF-BIL-06 graceEndsAt is pastDueSince plus 7 days only while past due', () => {
    const pastDueSince = new Date('2026-05-08T00:00:00Z');
    expect(overviewOf({ planStatus: 'past_due', pastDueSince }).subscription).toMatchObject({
      status: 'past_due',
      pastDueSince: '2026-05-08T00:00:00.000Z',
      graceEndsAt: '2026-05-15T00:00:00.000Z',
    });
    expect(overviewOf({ planStatus: 'active', pastDueSince }).subscription).toMatchObject({
      graceEndsAt: null,
    });
  });

  it('RF-BIL-06 retentionNoticeUntil only while in the future', () => {
    const future = new Date('2026-05-20T00:00:00Z');
    const past = new Date('2026-05-01T00:00:00Z');
    expect(overviewOf({ retentionGraceUntil: future }).retentionNoticeUntil).toBe(
      future.toISOString(),
    );
    expect(overviewOf({ retentionGraceUntil: past }).retentionNoticeUntil).toBeNull();
    expect(overviewOf({ retentionGraceUntil: now }).retentionNoticeUntil).toBeNull();
    expect(overviewOf({}).retentionNoticeUntil).toBeNull();
  });
});
