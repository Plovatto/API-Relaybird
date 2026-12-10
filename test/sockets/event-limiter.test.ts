import { describe, expect, it } from 'vitest';
import { createEventLimiter, createKeyedEventLimiter } from '../../src/sockets/event-limiter.js';

describe('socket event limiter', () => {
  it('allows the limit within a window, refuses the next event and resets after the window', () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const allow = createEventLimiter({ windowMs: 60_000, limit: 2 }, () => now);

    expect([allow(), allow(), allow()]).toEqual([true, true, false]);

    now = new Date(now.getTime() + 60_000);

    expect(allow()).toBe(true);
  });

  it('SEG-11 counts each key apart and forgets the keys whose window ended', () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const limiter = createKeyedEventLimiter({ windowMs: 60_000, limit: 2 }, () => now);

    expect(['a', 'a', 'a', 'b'].map((key) => limiter.allow(key))).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(limiter.size()).toBe(2);

    now = new Date(now.getTime() + 60_000);

    expect(limiter.allow('c')).toBe(true);
    expect(limiter.size()).toBe(1);
    expect(limiter.allow('a')).toBe(true);
  });

  it('SEG-11 tells how many seconds remain until the window of a key ends', () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const limiter = createKeyedEventLimiter({ windowMs: 60_000, limit: 1 }, () => now);

    expect(limiter.retryAfterSeconds('a')).toBe(1);

    limiter.allow('a');
    now = new Date(now.getTime() + 20_500);

    expect(limiter.retryAfterSeconds('a')).toBe(40);
  });
});
