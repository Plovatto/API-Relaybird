export interface ConnectionLimiter {
  acquire(key: string): (() => void) | null;
}

export const createConnectionLimiter = (maxPerKey: number): ConnectionLimiter => {
  const open = new Map<string, number>();
  return {
    acquire: (key) => {
      const current = open.get(key) ?? 0;
      if (current >= maxPerKey) return null;
      open.set(key, current + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const remaining = (open.get(key) ?? 1) - 1;
        if (remaining > 0) open.set(key, remaining);
        else open.delete(key);
      };
    },
  };
};
