import { expect } from 'vitest';

export const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export const waitUntil = async (condition: () => boolean, attempts = 100) => {
  for (let attempt = 0; attempt < attempts && !condition(); attempt += 1) await pause(20);
  expect(condition()).toBe(true);
};
