import { describe, expect, it } from 'vitest';
import { createConnectionLimiter } from '../../src/sockets/connection-limiter.js';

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
});
