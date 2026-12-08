export const JSON_BODY_LIMIT = '100kb';
export const HSTS_MAX_AGE_SECONDS = 31_536_000;

export interface RateLimitConfig {
  windowMs: number;
  limit: number;
}

export const GLOBAL_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 300 };

export const HEALTH_DATABASE_TIMEOUT_MS = 3000;
