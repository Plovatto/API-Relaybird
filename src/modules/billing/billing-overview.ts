import { PAST_DUE_GRACE_MS } from '../../config/billing.js';
import { limitsFor, PLAN_PRICES_USD_MONTHLY } from '../../config/plans.js';
import { PLANS, type Organization } from '../../database/schema/index.js';
import type { BillingOverviewResponse, UsageLevel } from './billing.model.js';

const WARNING_PERCENT = 80;
const PERCENT = 100;

export type BillingOrganization = Pick<
  Organization,
  | 'plan'
  | 'planStatus'
  | 'currentPeriodEnd'
  | 'cancelAtPeriodEnd'
  | 'pastDueSince'
  | 'retentionGraceUntil'
>;

export interface BillingUsage {
  aiReplies: { used: number; limit: number; period: string };
  documents: number;
  storageBytes: number;
  chunks: number;
  members: number;
  webhookEndpoints: number;
}

export interface BillingOverviewInput {
  organization: BillingOrganization;
  usage: BillingUsage;
  billingConfigured: boolean;
  now: Date;
}

export const usageLevel = (used: number, limit: number): UsageLevel => {
  if (used >= limit) return 'exceeded';
  return used * PERCENT >= limit * WARNING_PERCENT ? 'warning' : 'ok';
};

const isoOrNull = (date: Date | null): string | null => (date ? date.toISOString() : null);

const subscriptionOf = (
  organization: BillingOrganization,
): BillingOverviewResponse['subscription'] => {
  if (organization.planStatus === null) return null;
  const { pastDueSince } = organization;
  const graceEnd =
    organization.planStatus === 'past_due' && pastDueSince
      ? new Date(pastDueSince.getTime() + PAST_DUE_GRACE_MS)
      : null;
  return {
    status: organization.planStatus,
    currentPeriodEnd: isoOrNull(organization.currentPeriodEnd),
    cancelAtPeriodEnd: organization.cancelAtPeriodEnd,
    pastDueSince: isoOrNull(pastDueSince),
    graceEndsAt: isoOrNull(graceEnd),
  };
};

export const buildBillingOverview = ({
  organization,
  usage,
  billingConfigured,
  now,
}: BillingOverviewInput): BillingOverviewResponse => {
  const limits = limitsFor(organization.plan);
  const line = (used: number, limit: number) => ({ used, limit });
  const retentionEnd = organization.retentionGraceUntil;
  return {
    plan: organization.plan,
    billingConfigured,
    testMode: true,
    subscription: subscriptionOf(organization),
    retentionNoticeUntil:
      retentionEnd && retentionEnd.getTime() > now.getTime() ? retentionEnd.toISOString() : null,
    usage: {
      aiReplies: {
        ...line(usage.aiReplies.used, usage.aiReplies.limit),
        period: usage.aiReplies.period,
        level: usageLevel(usage.aiReplies.used, usage.aiReplies.limit),
      },
      documents: line(usage.documents, limits.documents),
      storageBytes: line(usage.storageBytes, limits.storageBytes),
      chunks: line(usage.chunks, limits.chunks),
      members: line(usage.members, limits.members),
      webhookEndpoints: line(usage.webhookEndpoints, limits.webhookEndpoints),
    },
    plans: PLANS.map((id) => ({
      id,
      priceUsdMonthly: PLAN_PRICES_USD_MONTHLY[id],
      limits: limitsFor(id),
    })),
  };
};
