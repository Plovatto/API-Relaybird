import type { DailyTime } from '../lib/zoned-time.js';

export const RETENTION_MODES = ['off', 'dry-run', 'enforce'] as const;

export type RetentionMode = (typeof RETENTION_MODES)[number];

export const DEFAULT_RETENTION_MODE: RetentionMode = 'dry-run';

export const RETENTION_JOB = 'retention.run';

export const RETENTION_JOB_MAX_ATTEMPTS = 3;

export const RETENTION_SCHEDULE: DailyTime = {
  timeZone: 'America/Sao_Paulo',
  hour: 3,
  minute: 0,
};

export const RETENTION_BATCH_SIZE = 500;

export const RETENTION_RUN_BUDGET_MS = 10 * 60_000;

export const RETENTION_LOCK_NAME = 'relaybird:retention';

export const DAY_MS = 24 * 60 * 60_000;

export const VISITOR_RETENTION_DAYS = 30;
