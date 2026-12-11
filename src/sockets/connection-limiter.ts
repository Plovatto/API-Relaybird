export interface ConnectionLimiter<Key = string> {
  acquire(key: Key): (() => void) | null;
}

export interface SlotSocket {
  readonly conn: {
    readonly readyState: string;
    once(event: 'close', listener: () => void): unknown;
    off(event: 'close', listener: () => void): unknown;
  };
  once(event: 'disconnect', listener: () => void): unknown;
}

export type SlotOutcome = 'held' | 'full' | 'closed';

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

export const holdConnectionSlot = <Key>(
  limiter: ConnectionLimiter<Key>,
  key: Key,
  socket: SlotSocket,
): SlotOutcome => {
  const release = limiter.acquire(key);
  if (!release) return 'full';
  const { conn } = socket;
  if (conn.readyState !== 'open') {
    release();
    return 'closed';
  }
  const free = () => {
    conn.off('close', free);
    release();
  };
  conn.once('close', free);
  socket.once('disconnect', free);
  return 'held';
};
