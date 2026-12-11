import { describe, expect, it } from 'vitest';
import {
  AGENT_MESSAGE_MAX_LENGTH,
  ASSIGNED_CONVERSATIONS_LIMIT,
  EXPORT_LIMITS,
  INACTIVITY_LIMITS_MS,
  INBOX,
  OFFLINE_REQUEUE,
  STAFF_MESSAGE_RATE_LIMIT,
  STAFF_SOCKET,
} from '../../src/config/conversations.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

describe('conversation constants', () => {
  it('RF-HUM-03 the agent message and assigned limits match the plan', () => {
    expect(AGENT_MESSAGE_MAX_LENGTH).toBe(4000);
    expect(ASSIGNED_CONVERSATIONS_LIMIT).toBe(5);
  });

  it('RF-HUM-09 the inactivity limits are 30 minutes, 2 hours and 24 hours', () => {
    expect(INACTIVITY_LIMITS_MS).toEqual({
      ai: 30 * MINUTE_MS,
      assigned: 2 * HOUR_MS,
      waiting: 24 * HOUR_MS,
    });
  });

  it('RN-15 the offline grace is 2 minutes and the requeue is 5 minutes', () => {
    expect(OFFLINE_REQUEUE).toEqual({ graceMs: 2 * MINUTE_MS, requeueAfterMs: 5 * MINUTE_MS });
  });

  it('RF-HUM-03 the staff rate, socket and inbox limits match the plan', () => {
    expect(STAFF_MESSAGE_RATE_LIMIT).toEqual({ windowMs: MINUTE_MS, limit: 60 });
    expect(STAFF_SOCKET).toEqual({
      typingIntervalMs: 2000,
      seenIntervalMs: 2000,
      maxRoomsPerSocket: 20,
    });
    expect(INBOX).toEqual({
      pageSize: 25,
      maxPageSize: 100,
      previewLength: 140,
      searchMinLength: 2,
      searchMaxLength: 100,
    });
  });

  it('RF-HUM-10 the export limits match the plan', () => {
    expect(EXPORT_LIMITS).toEqual({
      maxPeriodDays: 90,
      ttlMs: 24 * HOUR_MS,
      requestRateLimit: { windowMs: HOUR_MS, limit: 5 },
      maxBytes: 20 * 1024 * 1024,
      maxAttempts: 3,
    });
  });
});
