import type { Logger } from 'pino';
import type { RetentionMode } from '../../config/retention.js';
import type { Database } from '../../database/client.js';

export type ActiveRetentionMode = Exclude<RetentionMode, 'off'>;

export interface RetentionStepContext {
  db: Database;
  now: Date;
  mode: ActiveRetentionMode;
  logger: Logger;
  budgetExpired: () => boolean;
}

export interface RetentionStepResult {
  count: number;
  finished: boolean;
}

export interface RetentionStep {
  name: string;
  run: (context: RetentionStepContext) => Promise<RetentionStepResult>;
}

export interface RetentionSummary {
  startedAt: string;
  finishedAt: string;
  mode: ActiveRetentionMode;
  finished: boolean;
  counts: Record<string, number>;
}

export interface RetentionSummarySink {
  set: (summary: RetentionSummary) => void;
}
