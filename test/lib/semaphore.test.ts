import { describe, expect, it } from 'vitest';
import { Semaphore } from '../../src/lib/semaphore.js';

describe('semaphore', () => {
  it('never runs more than 2 tasks at once and finishes all of them', async () => {
    const semaphore = new Semaphore(2);
    let running = 0;
    let peak = 0;
    const task = async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return 'done';
    };

    const results = await Promise.all(Array.from({ length: 8 }, () => semaphore.run(task)));

    expect(results).toEqual(Array.from({ length: 8 }, () => 'done'));
    expect(peak).toBe(2);
  });

  it('releases the slot when a task fails', async () => {
    const semaphore = new Semaphore(1);

    await expect(semaphore.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');

    await expect(semaphore.run(() => Promise.resolve('next'))).resolves.toBe('next');
  });
});
