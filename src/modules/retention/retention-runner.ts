import type { Logger } from 'pino';
import { RETENTION_RUN_BUDGET_MS } from '../../config/retention.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { RetentionLock } from './retention-lock.js';
import type {
  ActiveRetentionMode,
  RetentionStep,
  RetentionSummary,
  RetentionSummarySink,
} from './retention-step.js';
import { RETENTION_STEPS } from './retention-steps.js';

export interface RetentionRunnerDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  mode: ActiveRetentionMode;
  lock: RetentionLock;
  summary?: RetentionSummarySink | undefined;
  steps?: readonly RetentionStep[];
  budgetMs?: number;
}

interface RetentionRunner {
  run: () => Promise<RetentionSummary | undefined>;
}

export const createRetentionRunner = ({
  db,
  clock,
  logger,
  mode,
  lock,
  summary: sink,
  steps = RETENTION_STEPS,
  budgetMs = RETENTION_RUN_BUDGET_MS,
}: RetentionRunnerDeps): RetentionRunner => ({
  run: async () => {
    const handle = await lock.acquire();
    if (handle === undefined) {
      logger.info({ mode }, 'retention.skipped');
      return undefined;
    }
    try {
      const startedAt = clock();
      const deadline = startedAt.getTime() + budgetMs;
      const budgetExpired = () => clock().getTime() >= deadline;
      const counts: Record<string, number> = {};
      let finished = true;
      for (const step of steps) {
        if (budgetExpired()) {
          finished = false;
          break;
        }
        try {
          const result = await step.run({ db, now: startedAt, mode, logger, budgetExpired });
          counts[step.name] = result.count;
          finished &&= result.finished;
        } catch (error) {
          finished = false;
          logger.error(
            {
              step: step.name,
              mode,
              errorName: error instanceof Error ? error.name : 'UnknownError',
            },
            'retention.step.failed',
          );
        }
      }
      const summary: RetentionSummary = {
        startedAt: startedAt.toISOString(),
        finishedAt: clock().toISOString(),
        mode,
        finished,
        counts,
      };
      sink?.set(summary);
      logger.info(summary, 'retention.run');
      return summary;
    } finally {
      await handle.release();
    }
  },
});
