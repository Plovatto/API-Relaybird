import type { RateLimitConfig } from './limits.js';
import type { PermissionKey } from './permissions.js';

const HOUR_MS = 3_600_000;

export const DEMO_ACCOUNT_EMAIL = 'demo@relaybird.dev';

export const DEMO_SESSION_IDLE_TTL_MS = 2 * HOUR_MS;
export const DEMO_SESSION_ABSOLUTE_TTL_MS = 8 * HOUR_MS;
export const DEMO_MAX_ACTIVE_SESSIONS = 200;

export const DEMO_LOGIN_RATE_LIMIT: RateLimitConfig = { windowMs: HOUR_MS, limit: 10 };

export const DEMO_BLOCKED_PERMISSIONS: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  'org:write',
  'org:delete',
  'org:transfer',
  'members:write',
  'documents:write',
  'assistant:write',
  'widget:write',
  'conversations:delete',
  'billing:manage',
  'webhooks:write',
]);

export const DEMO_SOCKETS_PER_SESSION = 3;
export const DEMO_SOCKETS_TOTAL = 200;
