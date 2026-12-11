import { ANALYTICS_PERIODS, DEFAULT_ANALYTICS_PERIOD } from '../../config/analytics.js';
import { z } from '../../lib/zod.js';

export const AnalyticsParamsSchema = z.object({ orgId: z.uuid() });

export const AnalyticsQuerySchema = z.object({
  period: z.enum(ANALYTICS_PERIODS).default(DEFAULT_ANALYTICS_PERIOD),
});

const RateSchema = z.number().nullable();

const SecondsSchema = z.number().nullable();

export const AnalyticsTotalsSchema = z.object({
  conversations: z.number().int(),
  closed: z.number().int(),
  aiResolved: z.number().int(),
  aiResolvedRate: RateSchema,
  handedOff: z.number().int(),
  handoffRate: RateSchema,
  claimed: z.number().int(),
  medianTimeToClaimSeconds: SecondsSchema,
  replied: z.number().int(),
  medianFirstHumanReplySeconds: SecondsSchema,
  helpful: z.number().int(),
  notHelpful: z.number().int(),
  helpfulRate: RateSchema,
});

export const ConversationsByDaySchema = z.object({
  date: z.string(),
  count: z.number().int(),
});

export const AnalyticsResponseSchema = z.object({
  period: z.enum(ANALYTICS_PERIODS),
  timezone: z.string(),
  from: z.string(),
  to: z.string(),
  generatedAt: z.iso.datetime(),
  totals: AnalyticsTotalsSchema,
  conversationsByDay: z.array(ConversationsByDaySchema),
});

export type AnalyticsQuery = z.infer<typeof AnalyticsQuerySchema>;
export type AnalyticsTotals = z.infer<typeof AnalyticsTotalsSchema>;
export type AnalyticsResponse = z.infer<typeof AnalyticsResponseSchema>;
