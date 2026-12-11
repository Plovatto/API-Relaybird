import { describe, expect, it } from 'vitest';
import {
  WEBHOOK_DELIVERY,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_TEST_EVENT_TYPE,
  WEBHOOK_TEST_RATE_LIMIT,
} from '../../src/config/webhooks.js';

describe('webhook constants', () => {
  it('RF-HOOK-03 seven attempts follow six increasing retry delays', () => {
    expect(WEBHOOK_DELIVERY.maxAttempts).toBe(7);
    expect(WEBHOOK_DELIVERY.retryDelaysMs).toHaveLength(WEBHOOK_DELIVERY.maxAttempts - 1);
    const delays = [...WEBHOOK_DELIVERY.retryDelaysMs];
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
  });

  it('RF-HOOK-04 the endpoint is disabled after 3 days and the log keeps 30 days', () => {
    expect(WEBHOOK_DELIVERY.disableAfterMs).toBe(3 * 24 * 60 * 60 * 1000);
    expect(WEBHOOK_DELIVERY.logRetentionMs).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('RF-HOOK-02 the test event is never subscribable', () => {
    expect(new Set<string>(WEBHOOK_EVENT_TYPES).has(WEBHOOK_TEST_EVENT_TYPE)).toBe(false);
  });

  it('RF-HOOK-05 test and redeliver share 30 sends per hour', () => {
    expect(WEBHOOK_TEST_RATE_LIMIT).toEqual({ windowMs: 60 * 60 * 1000, limit: 30 });
  });
});
