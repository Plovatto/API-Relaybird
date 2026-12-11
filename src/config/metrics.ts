import type { RateLimitConfig } from './limits.js';

export const METRICS_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 20 };

export const METRICS_SNAPSHOT_TTL_MS = 15_000;

export const METRICS_JOB_WINDOW_MS = 24 * 60 * 60 * 1000;

export const METRICS_PATH = '/internal/metrics';
