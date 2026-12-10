export const JSON_BODY_LIMIT = '100kb';
export const HSTS_MAX_AGE_SECONDS = 31_536_000;

export interface RateLimitConfig {
  windowMs: number;
  limit: number;
}

export const GLOBAL_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 300 };

export const globalRateLimitFor = (perMinute: number | undefined): RateLimitConfig =>
  perMinute === undefined ? GLOBAL_RATE_LIMIT : { ...GLOBAL_RATE_LIMIT, limit: perMinute };

export const HEALTH_DATABASE_TIMEOUT_MS = 3000;
export const STORAGE_HEALTH_TIMEOUT_MS = 3000;

export interface JobQueueConfig {
  defaultMaxAttempts: number;
  backoffBaseMs: number;
  backoffCapMs: number;
  backoffJitter: number;
  leaseMs: number;
  pollActiveMs: number;
  pollMaxMs: number;
  stopTimeoutMs: number;
}

export const JOB_QUEUE: JobQueueConfig = {
  defaultMaxAttempts: 5,
  backoffBaseMs: 30_000,
  backoffCapMs: 3_600_000,
  backoffJitter: 0.1,
  leaseMs: 600_000,
  pollActiveMs: 1_000,
  pollMaxMs: 300_000,
  stopTimeoutMs: 25_000,
};

export const USER_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 300 };

export const INVITE_PREVIEW_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 30 };

export const SOCKET_EVENT_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 30 };

export const SOCKET_MAX_CONNECTIONS_PER_USER = 10;

export const SOCKET_PING_INTERVAL_MS = 20_000;

export const SOCKET_PING_TIMEOUT_MS = 25_000;

export const SOCKET_MAX_PAYLOAD_BYTES = 102_400;

export const SOCKET_RECOVERY_WINDOW_MS = 120_000;
