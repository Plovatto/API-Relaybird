import { describe, expect, it } from 'vitest';
import { JOB_QUEUE } from '../../src/config/limits.js';
import { computeBackoffMs } from '../../src/jobs/backoff.js';

const middle = () => 0.5;
const lowest = () => 0;
const highest = () => 1;

describe('computeBackoffMs', () => {
  it('RNF-10 doubles from 30 seconds on every attempt', () => {
    const schedule = [1, 2, 3, 4, 5, 6].map((attempt) => computeBackoffMs(attempt, middle));

    expect(schedule).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 960_000]);
  });

  it('RNF-10 never exceeds one hour', () => {
    expect(computeBackoffMs(8, middle)).toBe(3_600_000);
    expect(computeBackoffMs(30, middle)).toBe(3_600_000);
    expect(computeBackoffMs(30, highest)).toBe(JOB_QUEUE.backoffCapMs);
  });

  it('RNF-10 keeps the jitter within 10 percent of the base delay', () => {
    expect(computeBackoffMs(3, lowest)).toBe(108_000);
    expect(computeBackoffMs(3, highest)).toBe(132_000);

    for (let step = 0; step <= 20; step += 1) {
      const delay = computeBackoffMs(3, () => step / 20);
      expect(delay).toBeGreaterThanOrEqual(108_000);
      expect(delay).toBeLessThanOrEqual(132_000);
    }
  });

  it('RNF-10 treats an attempt below one as the first attempt', () => {
    expect(computeBackoffMs(0, middle)).toBe(30_000);
  });
});
