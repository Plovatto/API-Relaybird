import type { RateLimitConfig } from './limits.js';

export const ACCOUNT_EXPORT_FORMAT = 'relaybird-account-export';
export const ACCOUNT_EXPORT_VERSION = 1;
export const ACCOUNT_EXPORT_AUDIT_EVENT_LIMIT = 5000;
export const ACCOUNT_EXPORT_SESSION_LIMIT = 1000;
export const ACCOUNT_EXPORT_RATE_LIMIT: RateLimitConfig = { windowMs: 3_600_000, limit: 5 };
