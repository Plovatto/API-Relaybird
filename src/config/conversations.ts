import type { RateLimitConfig } from './limits.js';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const DISPLAY_NAME_MAX_LENGTH = 40;

export const PRESENCE_STATUSES = ['online', 'away'] as const;

export type PresenceStatus = (typeof PRESENCE_STATUSES)[number];

export const AGENT_MESSAGE_MAX_LENGTH = 4000;

export const ASSIGNED_CONVERSATIONS_LIMIT = 5;

export const INACTIVITY_LIMITS_MS = {
  ai: 30 * MINUTE_MS,
  assigned: 2 * HOUR_MS,
  waiting: 24 * HOUR_MS,
} as const;

export const INACTIVITY_SWEEP = {
  batchSize: 100,
  minDelayMs: MINUTE_MS,
} as const;

export const OFFLINE_REQUEUE = {
  graceMs: 2 * MINUTE_MS,
  requeueAfterMs: 5 * MINUTE_MS,
} as const;

export const STAFF_MESSAGE_RATE_LIMIT: RateLimitConfig = { windowMs: MINUTE_MS, limit: 60 };

export const STAFF_SOCKET = {
  typingIntervalMs: 2 * SECOND_MS,
  seenIntervalMs: 2 * SECOND_MS,
  maxRoomsPerSocket: 20,
} as const;

export const INBOX = {
  pageSize: 25,
  maxPageSize: 100,
  previewLength: 140,
  searchMinLength: 2,
  searchMaxLength: 100,
} as const;

export const EXPORT_KINDS = ['conversations'] as const;

export type ExportKind = (typeof EXPORT_KINDS)[number];

export const EXPORT_STATUSES = ['queued', 'running', 'ready', 'failed'] as const;

export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export const EXPORT_ERROR_CODES = ['EXPORT_TOO_LARGE', 'PROCESSING_FAILED'] as const;

export type ExportErrorCode = (typeof EXPORT_ERROR_CODES)[number];

export const EXPORT_LIMITS = {
  maxPeriodDays: 90,
  ttlMs: DAY_MS,
  requestRateLimit: { windowMs: HOUR_MS, limit: 5 } satisfies RateLimitConfig,
  maxBytes: 20 * 1024 * 1024,
  maxAttempts: 3,
} as const;
