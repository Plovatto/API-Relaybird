import type { Timers } from '../../src/jobs/worker.js';

interface Entry {
  delayMs: number;
  callback: () => void;
  cancelled: boolean;
  fired: boolean;
}

export const createFakeTimers = () => {
  const entries: Entry[] = [];

  const timers: Timers = {
    set: (callback, delayMs) => {
      const entry: Entry = { delayMs, callback, cancelled: false, fired: false };
      entries.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
  };

  const active = () => entries.filter((entry) => !entry.cancelled && !entry.fired);

  const fire = () => {
    const entry = active().at(-1);
    if (!entry) {
      throw new Error('no active timer to fire');
    }
    entry.fired = true;
    entry.callback();
    return entry.delayMs;
  };

  return {
    timers,
    active,
    fire,
    scheduledDelays: () => entries.map((entry) => entry.delayMs),
  };
};
