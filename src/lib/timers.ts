export interface Timers {
  set: (callback: () => void, delayMs: number) => () => void;
}

export const systemTimers: Timers = {
  set: (callback, delayMs) => {
    const handle = setTimeout(callback, delayMs);
    return () => {
      clearTimeout(handle);
    };
  },
};
