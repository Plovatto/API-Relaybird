type Listener = () => void;

const listeners = new Set<Listener>();

export const onJobEnqueued = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const signalJobEnqueued = (): void => {
  for (const listener of listeners) {
    listener();
  }
};
