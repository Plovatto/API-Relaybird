import { limitsFor } from '../../config/plans.js';
import type { Database } from '../../database/client.js';
import {
  accumulateTokens,
  findOrganizationPlan,
  findUsage,
  releaseMessage,
  reserveMessage,
} from './quota.repository.js';

const PERIOD_LENGTH = 7;

export interface AiUsage {
  used: number;
  limit: number;
}

export interface TokenUsage {
  tokensIn: number;
  tokensOut: number;
}

export const usagePeriod = (now: Date): string => now.toISOString().slice(0, PERIOD_LENGTH);

const aiMessageLimit = async (db: Database, organizationId: string): Promise<number> => {
  const plan = await findOrganizationPlan(db, organizationId);
  return plan === undefined ? 0 : limitsFor(plan).aiRepliesPerMonth;
};

export const reserveAiMessage = async (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<boolean> =>
  reserveMessage(db, organizationId, usagePeriod(now), await aiMessageLimit(db, organizationId));

export const refundAiMessage = (db: Database, organizationId: string, now: Date): Promise<void> =>
  releaseMessage(db, organizationId, usagePeriod(now));

export const addTokens = (
  db: Database,
  organizationId: string,
  now: Date,
  usage: TokenUsage,
): Promise<void> =>
  accumulateTokens(db, organizationId, usagePeriod(now), usage.tokensIn, usage.tokensOut);

export const getUsage = async (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<AiUsage> => {
  const [totals, limit] = await Promise.all([
    findUsage(db, organizationId, usagePeriod(now)),
    aiMessageLimit(db, organizationId),
  ]);
  return { used: totals.aiMessages, limit };
};

export const hasAiMessageQuota = async (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<boolean> => {
  const { used, limit } = await getUsage(db, organizationId, now);
  return used < limit;
};
