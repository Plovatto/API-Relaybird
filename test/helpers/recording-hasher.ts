import type { PasswordHasher } from '../../src/lib/password.js';
import { createFastPasswordHasher } from './fast-password-hasher.js';

export const recordingHasher = () => {
  const passwords: string[] = [];
  const inner = createFastPasswordHasher();
  const hasher: PasswordHasher = {
    hash: (password) => {
      passwords.push(password);
      return inner.hash(password);
    },
    verify: (password, stored) => inner.verify(password, stored),
    verifyDummy: (password) => inner.verifyDummy(password),
  };
  return { hasher, passwords };
};
