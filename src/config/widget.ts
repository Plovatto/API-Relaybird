import {
  SOCKET_PING_INTERVAL_MS,
  SOCKET_PING_TIMEOUT_MS,
  SOCKET_RECOVERY_WINDOW_MS,
  type RateLimitConfig,
} from './limits.js';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const WIDGET_POSITIONS = ['right', 'left'] as const;

export type WidgetPosition = (typeof WIDGET_POSITIONS)[number];

export const WIDGET_COLOR_PATTERN = '^#[0-9a-f]{6}$';

export const WIDGET_DEFAULTS = {
  color: '#2563eb',
  position: 'right',
  testMode: false,
  hideBadge: false,
} as const satisfies {
  color: string;
  position: WidgetPosition;
  testMode: boolean;
  hideBadge: boolean;
};

export const WIDGET_PUBLIC_KEY = {
  prefix: 'pk_live_',
  randomLength: 24,
} as const;

const PUBLIC_KEY_PATTERN = new RegExp(
  `^${WIDGET_PUBLIC_KEY.prefix}[A-Za-z0-9]{${String(WIDGET_PUBLIC_KEY.randomLength)}}$`,
);

export const isPublicKey = (value: unknown): value is string =>
  typeof value === 'string' && PUBLIC_KEY_PATTERN.test(value);

export const WIDGET_LIMITS = {
  maxAllowedDomains: 10,
  launcherLabelMaxLength: 30,
  installationsMaxItems: 5,
} as const;

export const VISITOR_LIMITS = {
  messageMaxLength: 1000,
  contactNameMaxLength: 80,
  contactEmailMaxLength: 254,
  pageUrlMaxLength: 2000,
} as const;

export const VISITOR_TOKEN = {
  prefix: 'vt_',
  randomBytes: 32,
  ttlMs: 30 * DAY_MS,
  renewalIntervalMs: HOUR_MS,
} as const;

export const VISITOR_HISTORY_MESSAGES = 6;

export const VISITOR_CONVERSATION_MESSAGES = 200;

export const VISITOR_MESSAGE_RATE_LIMIT: RateLimitConfig = { windowMs: MINUTE_MS, limit: 10 };

export const VISITOR_ACTION_RATE_LIMIT: RateLimitConfig = { windowMs: MINUTE_MS, limit: 20 };

export const VISITOR_HANDSHAKE_RATE_LIMIT: RateLimitConfig = { windowMs: MINUTE_MS, limit: 30 };

export const VISITOR_DAILY_MESSAGE_LIMIT = 100;

export const DEMO_VISITOR_DAILY_MESSAGE_LIMIT = 20;

export const VISITOR_IP_ORGANIZATION_RATE_LIMIT: RateLimitConfig = {
  windowMs: HOUR_MS,
  limit: 60,
};

export const VISITOR_SESSION_RATE_LIMIT: RateLimitConfig = { windowMs: HOUR_MS, limit: 10 };

export const WIDGET_CONFIG_RATE_LIMIT: RateLimitConfig = { windowMs: MINUTE_MS, limit: 120 };

export const VISITOR_SOCKET = {
  maxConnectionsPerVisitor: 3,
  pingIntervalMs: SOCKET_PING_INTERVAL_MS,
  pingTimeoutMs: SOCKET_PING_TIMEOUT_MS,
  recoveryWindowMs: SOCKET_RECOVERY_WINDOW_MS,
  messageRateLimit: VISITOR_MESSAGE_RATE_LIMIT,
  handshakeRateLimit: VISITOR_HANDSHAKE_RATE_LIMIT,
  typingIntervalMs: 2 * SECOND_MS,
} as const;
