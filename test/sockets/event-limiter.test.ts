import { describe, expect, it } from 'vitest';
import { createEventLimiter } from '../../src/sockets/event-limiter.js';

describe('socket event limiter', () => {
  it('allows the limit within a window, refuses the next event and resets after the window', () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const allow = createEventLimiter({ windowMs: 60_000, limit: 2 }, () => now);

    expect([allow(), allow(), allow()]).toEqual([true, true, false]);

    now = new Date(now.getTime() + 60_000);

    expect(allow()).toBe(true);
  });
});
