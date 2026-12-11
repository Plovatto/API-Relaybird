import { PLANS, PLAN_STATUSES } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

export const BillingOrganizationParamsSchema = z.object({ orgId: z.uuid() });

const UsageLineSchema = z.object({
  used: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
});

const PlanLimitsSchema = z.object({
  aiRepliesPerMonth: z.number().int(),
  documents: z.number().int(),
  storageBytes: z.number().int(),
  chunks: z.number().int(),
  members: z.number().int(),
  webhookEndpoints: z.number().int(),
  conversationRetentionDays: z.number().int(),
});

export const SubscriptionOverviewSchema = z.object({
  status: z.enum(PLAN_STATUSES),
  currentPeriodEnd: z.iso.datetime().nullable(),
  cancelAtPeriodEnd: z.boolean(),
  pastDueSince: z.iso.datetime().nullable(),
  graceEndsAt: z.iso.datetime().nullable(),
});

export const BillingOverviewResponseSchema = z.object({
  plan: z.enum(PLANS),
  billingConfigured: z.boolean(),
  testMode: z.literal(true),
  subscription: SubscriptionOverviewSchema.nullable(),
  retentionNoticeUntil: z.iso.datetime().nullable(),
  usage: z.object({
    aiReplies: UsageLineSchema.extend({
      period: z.string(),
      level: z.enum(['ok', 'warning', 'exceeded']),
    }),
    documents: UsageLineSchema,
    storageBytes: UsageLineSchema,
    chunks: UsageLineSchema,
    members: UsageLineSchema,
    webhookEndpoints: UsageLineSchema,
  }),
  plans: z.array(
    z.object({
      id: z.enum(PLANS),
      priceUsdMonthly: z.number().int().nonnegative(),
      limits: PlanLimitsSchema,
    }),
  ),
});

export type BillingOverviewResponse = z.infer<typeof BillingOverviewResponseSchema>;
export type UsageLevel = BillingOverviewResponse['usage']['aiReplies']['level'];
