import type { RateLimitConfig } from '../config/limits.js';
import type { Clock } from '../lib/clock.js';

export const createEventLimiter = (config: RateLimitConfig, clock: Clock): (() => boolean) => {
  let windowStart = clock().getTime();
  let count = 0;
  return () => {
    const now = clock().getTime();
    if (now - windowStart >= config.windowMs) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= config.limit;
  };
};
