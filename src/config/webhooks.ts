const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const WEBHOOK_EVENT_TYPES = [
  'conversation.created',
  'conversation.handoff_requested',
  'conversation.assigned',
  'conversation.closed',
  'message.created',
  'contact.captured',
  'document.ready',
  'document.failed',
] as const;

export const WEBHOOK_TEST_EVENT_TYPE = 'webhook.test';

export const WEBHOOK_DELIVER_JOB = 'webhook.deliver';

export const WEBHOOK_EVENT_ID_PREFIX = 'evt_';

export const WEBHOOK_DELIVERY = {
  maxAttempts: 7,
  retryDelaysMs: [MINUTE_MS, 5 * MINUTE_MS, 30 * MINUTE_MS, 2 * HOUR_MS, 6 * HOUR_MS, 12 * HOUR_MS],
  timeoutMs: 5 * SECOND_MS,
  excerptBytes: 1024,
  disableAfterMs: 3 * DAY_MS,
  logRetentionMs: 30 * DAY_MS,
  pruneBatchSize: 500,
} as const;

export const WEBHOOK_URL = {
  maxLength: 2048,
  httpsPort: '443',
} as const;

export const WEBHOOK_LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
]);

export const WEBHOOK_DESCRIPTION_MAX_LENGTH = 200;

export const WEBHOOK_TEST_RATE_LIMIT = { windowMs: HOUR_MS, limit: 30 } as const;

export const WEBHOOK_SECRET = {
  prefix: 'whsec_',
  randomBytes: 32,
  hkdfInfo: 'webhook-secrets',
  sealVersion: 'v1',
  ivBytes: 12,
  tagBytes: 16,
} as const;

export const WEBHOOK_SIGNATURE = {
  scheme: 'v1',
  toleranceSeconds: 5 * 60,
  userAgent: 'Relaybird-Webhooks/1.0',
  headers: {
    signature: 'Relaybird-Signature',
    eventId: 'Relaybird-Event-Id',
    eventType: 'Relaybird-Event-Type',
  },
} as const;
