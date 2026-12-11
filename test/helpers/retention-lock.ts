import type { RetentionLock } from '../../src/modules/retention/retention-lock.js';

export const createInProcessLock = (): RetentionLock => {
  let held = false;
  return {
    acquire: () => {
      if (held) {
        return Promise.resolve(undefined);
      }
      held = true;
      return Promise.resolve({
        release: () => {
          held = false;
          return Promise.resolve();
        },
      });
    },
  };
};
