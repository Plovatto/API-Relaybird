import { describe, expect, it } from 'vitest';
import { actorKey } from '../../src/lib/actor-key.js';
import { createStaffConnectionLimiter } from '../../src/sockets/staff-connection-limiter.js';

const demo = (sessionId: string) => ({ userId: 'demo-user', sessionId, isDemo: true });
const regular = (sessionId: string) => ({ userId: 'regular-user', sessionId, isDemo: false });

const acquireMany = (
  limiter: ReturnType<typeof createStaffConnectionLimiter>,
  identity: ReturnType<typeof demo>,
  count: number,
) => Array.from({ length: count }, () => limiter.acquire(identity));

describe('staff connection limiter', () => {
  it('SEG-16 a demo session gets at most 3 staff sockets while two sessions get 6', () => {
    const limiter = createStaffConnectionLimiter();

    const first = acquireMany(limiter, demo('s1'), 4);
    const second = acquireMany(limiter, demo('s2'), 3);

    expect(first.map((release) => release !== null)).toEqual([true, true, true, false]);
    expect(second.every((release) => release !== null)).toBe(true);
  });

  it('SEG-16 a demo socket slot is freed when its socket is released', () => {
    const limiter = createStaffConnectionLimiter();
    const held = acquireMany(limiter, demo('s1'), 3);

    held[0]?.();

    expect(limiter.acquire(demo('s1'))).not.toBeNull();
  });

  it('SEG-16 the demo user is capped at 200 staff sockets in total', () => {
    const limiter = createStaffConnectionLimiter();
    const held = Array.from({ length: 200 }, (_, index) =>
      limiter.acquire(demo(`s${String(index)}`)),
    );

    expect(held.every((release) => release !== null)).toBe(true);
    expect(limiter.acquire(demo('overflow'))).toBeNull();
    held[0]?.();
    expect(limiter.acquire(demo('overflow'))).not.toBeNull();
  });

  it('SEG-16 a refused demo socket does not keep a session slot', () => {
    const limiter = createStaffConnectionLimiter();
    const filler = Array.from({ length: 200 }, (_, index) =>
      limiter.acquire(demo(`s${String(index)}`)),
    );

    expect(limiter.acquire(demo('late'))).toBeNull();
    filler.slice(0, 3).forEach((release) => release?.());
    expect(acquireMany(limiter, demo('late'), 3).every((release) => release !== null)).toBe(true);
  });

  it('SEG-16 regular users keep 10 staff sockets per user across sessions', () => {
    const limiter = createStaffConnectionLimiter();

    const first = acquireMany(limiter, regular('a'), 6);
    const second = acquireMany(limiter, regular('b'), 5);

    expect(first.every((release) => release !== null)).toBe(true);
    expect(second.map((release) => release !== null)).toEqual([true, true, true, true, false]);
  });
});

describe('actor key', () => {
  it('SEG-20 keys a demo user by session and a regular user by user id', () => {
    expect(actorKey(demo('s1'))).toBe('session:s1');
    expect(actorKey(regular('s1'))).toBe('regular-user');
  });
});
