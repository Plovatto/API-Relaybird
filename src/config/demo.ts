import type { RateLimitConfig } from './limits.js';

const HOUR_MS = 3_600_000;

export const DEMO_ACCOUNT_EMAIL = 'demo@relaybird.dev';
export const DEMO_ACCOUNT_NAME = 'Alex Rivera';
export const DEMO_DISPLAY_NAME = 'Alex';

export const DEMO_SESSION_IDLE_TTL_MS = 2 * HOUR_MS;
export const DEMO_SESSION_ABSOLUTE_TTL_MS = 8 * HOUR_MS;
export const DEMO_MAX_ACTIVE_SESSIONS = 200;

export const DEMO_LOGIN_RATE_LIMIT: RateLimitConfig = { windowMs: HOUR_MS, limit: 10 };

export const DEMO_SOCKETS_PER_SESSION = 3;
export const DEMO_SOCKETS_TOTAL = 200;
