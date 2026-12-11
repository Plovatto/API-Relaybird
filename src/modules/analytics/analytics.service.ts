import { ANALYTICS_PERIOD_DAYS } from '../../config/analytics.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { AnalyticsQuery, AnalyticsResponse } from './analytics.model.js';
import {
  findConversationMetrics,
  findConversationsByDay,
  type MetricsRow,
} from './analytics.repository.js';

export interface AnalyticsServiceDeps {
  db: Database;
  clock: Clock;
}

export interface AnalyticsScope {
  organizationId: string;
  timezone: string;
}

const rate = (numerator: number, denominator: number): number | null =>
  denominator === 0 ? null : numerator / denominator;

const toTotals = (row: MetricsRow): AnalyticsResponse['totals'] => ({
  conversations: row.conversations,
  closed: row.closed,
  aiResolved: row.ai_resolved,
  aiResolvedRate: rate(row.ai_resolved, row.closed),
  handedOff: row.handed_off,
  handoffRate: rate(row.handed_off, row.conversations),
  claimed: row.claimed,
  medianTimeToClaimSeconds: row.median_claim_seconds,
  replied: row.replied,
  medianFirstHumanReplySeconds: row.median_reply_seconds,
  helpful: row.helpful,
  notHelpful: row.not_helpful,
  helpfulRate: rate(row.helpful, row.helpful + row.not_helpful),
});

export const createAnalyticsService = ({ db, clock }: AnalyticsServiceDeps) => {
  const read = async (
    { organizationId, timezone }: AnalyticsScope,
    { period }: AnalyticsQuery,
  ): Promise<AnalyticsResponse> => {
    const now = clock();
    const window = { organizationId, timezone, now, days: ANALYTICS_PERIOD_DAYS[period] };
    const [metrics, conversationsByDay] = await Promise.all([
      findConversationMetrics(db, window),
      findConversationsByDay(db, window),
    ]);
    return {
      period,
      timezone,
      from: metrics.from_date,
      to: metrics.to_date,
      generatedAt: now.toISOString(),
      totals: toTotals(metrics),
      conversationsByDay,
    };
  };

  return { read };
};

export type AnalyticsService = ReturnType<typeof createAnalyticsService>;
