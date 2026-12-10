import type { RateLimitConfig } from '../config/limits.js';
import type { Clock } from '../lib/clock.js';

export interface KeyedEventLimiter {
  allow(key: string): boolean;
  retryAfterSeconds(key: string): number;
  size(): number;
}

interface Window {
  start: number;
  count: number;
}

export const createKeyedEventLimiter = (
  { windowMs, limit }: RateLimitConfig,
  clock: Clock,
): KeyedEventLimiter => {
  const windows = new Map<string, Window>();
  let lastSweep = clock().getTime();
  const expired = (window: Window, now: number) => now - window.start >= windowMs;

  const sweep = (now: number) => {
    if (now - lastSweep < windowMs) return;
    lastSweep = now;
    for (const [key, window] of windows) {
      if (expired(window, now)) windows.delete(key);
    }
  };

  return {
    allow: (key) => {
      const now = clock().getTime();
      sweep(now);
      const current = windows.get(key);
      if (!current || expired(current, now)) {
        windows.set(key, { start: now, count: 1 });
        return limit >= 1;
      }
      current.count += 1;
      return current.count <= limit;
    },
    retryAfterSeconds: (key) => {
      const current = windows.get(key);
      if (!current) return 1;
      return Math.max(1, Math.ceil((current.start + windowMs - clock().getTime()) / 1000));
    },
    size: () => windows.size,
  };
};

export const createEventLimiter = (config: RateLimitConfig, clock: Clock): (() => boolean) => {
  const limiter = createKeyedEventLimiter(config, clock);
  return () => limiter.allow('');
};
