import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  createConnectionLimiter,
  holdConnectionSlot,
} from '../../src/sockets/connection-limiter.js';

const fakeSocket = (readyState = 'open') => {
  const conn = Object.assign(new EventEmitter(), { readyState });
  return Object.assign(new EventEmitter(), { conn });
};

describe('connection limiter', () => {
  it('SEG-16 refuses connections above the limit per key and frees a slot on release', () => {
    const limiter = createConnectionLimiter(2);
    const first = limiter.acquire('visitor-1');
    limiter.acquire('visitor-1');

    expect(limiter.acquire('visitor-1')).toBeNull();
    expect(limiter.acquire('visitor-2')).not.toBeNull();
    first?.();
    expect(limiter.acquire('visitor-1')).not.toBeNull();
  });

  it('releasing twice frees only one slot', () => {
    const limiter = createConnectionLimiter(2);
    const first = limiter.acquire('visitor-1');
    limiter.acquire('visitor-1');

    first?.();
    first?.();
    limiter.acquire('visitor-1');

    expect(limiter.acquire('visitor-1')).toBeNull();
  });

  it('SEG-16 a handshake whose transport closed before the slot was taken frees it at once', () => {
    const limiter = createConnectionLimiter(1);

    expect(holdConnectionSlot(limiter, 'user-1', fakeSocket('closed'))).toBe('closed');
    expect(holdConnectionSlot(limiter, 'user-1', fakeSocket())).toBe('held');
    expect(holdConnectionSlot(limiter, 'user-1', fakeSocket())).toBe('full');
  });

  it('SEG-16 a held slot is freed once by the disconnect or the transport close', () => {
    const limiter = createConnectionLimiter(2);
    const first = fakeSocket();
    const second = fakeSocket();
    holdConnectionSlot(limiter, 'user-1', first);
    holdConnectionSlot(limiter, 'user-1', second);

    first.emit('disconnect');
    first.conn.emit('close');
    second.conn.emit('close');

    expect(first.conn.listenerCount('close')).toBe(0);
    expect(holdConnectionSlot(limiter, 'user-1', fakeSocket())).toBe('held');
    expect(holdConnectionSlot(limiter, 'user-1', fakeSocket())).toBe('held');
    expect(holdConnectionSlot(limiter, 'user-1', fakeSocket())).toBe('full');
  });
});
