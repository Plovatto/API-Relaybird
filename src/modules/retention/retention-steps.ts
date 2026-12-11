import type { SQL } from 'drizzle-orm';
import { RETENTION_BATCH_SIZE } from '../../config/retention.js';
import { limitsFor } from '../../config/plans.js';
import {
  countExpired,
  deleteExpiredBatch,
  listLiveOrganizations,
  type RetentionOrganization,
  type RetentionTarget,
} from './conversation-retention.repository.js';
import { retentionFilters, type RetentionFilters } from './retention-filters.repository.js';
import type { RetentionStep, RetentionStepContext, RetentionStepResult } from './retention-step.js';

const ORGANIZATION_PAGE_SIZE = 100;

const conversationRetentionDays = (
  { plan, retentionGraceUntil }: RetentionOrganization,
  now: Date,
): number => {
  const inGrace = retentionGraceUntil !== null && retentionGraceUntil.getTime() > now.getTime();
  return limitsFor(inGrace ? 'pro' : plan).conversationRetentionDays;
};

const sweepOrganization = async (
  { db, mode, budgetExpired }: RetentionStepContext,
  target: RetentionTarget,
  organizationId: string,
  filter: SQL,
): Promise<RetentionStepResult> => {
  if (mode === 'dry-run') {
    return { count: await countExpired(db, target, organizationId, filter), finished: true };
  }
  let count = 0;
  while (!budgetExpired()) {
    const removed = await deleteExpiredBatch(
      db,
      target,
      organizationId,
      filter,
      RETENTION_BATCH_SIZE,
    );
    count += removed;
    if (removed < RETENTION_BATCH_SIZE) {
      return { count, finished: true };
    }
  }
  return { count, finished: false };
};

const organizationStep = (
  name: string,
  target: RetentionTarget,
  filterFor: (filters: RetentionFilters, retentionDays: number) => SQL,
): RetentionStep => ({
  name,
  run: async (context) => {
    const filters = retentionFilters(context.now);
    let total = 0;
    let afterId: string | undefined;
    for (;;) {
      const page = await listLiveOrganizations(context.db, afterId, ORGANIZATION_PAGE_SIZE);
      for (const organization of page) {
        if (context.budgetExpired()) {
          return { count: total, finished: false };
        }
        const filter = filterFor(filters, conversationRetentionDays(organization, context.now));
        const result = await sweepOrganization(context, target, organization.id, filter);
        total += result.count;
        if (result.count > 0) {
          context.logger.info(
            {
              step: name,
              mode: context.mode,
              organizationId: organization.id,
              count: result.count,
            },
            'retention.step',
          );
        }
        if (!result.finished) {
          return { count: total, finished: false };
        }
      }
      const last = page.at(-1);
      if (last === undefined || page.length < ORGANIZATION_PAGE_SIZE) {
        return { count: total, finished: true };
      }
      afterId = last.id;
    }
  },
});

export const RETENTION_STEPS: readonly RetentionStep[] = [
  organizationStep('conversations', 'conversations', (filters, days) =>
    filters.conversations(days),
  ),
  organizationStep('visitors', 'visitors', (filters, days) => filters.visitors(days)),
];
