import { createPasswordHasher } from '../../src/lib/password.js';

export const createFastPasswordHasher = () =>
  createPasswordHasher({ params: { cost: 2 ** 10, blockSize: 8, parallelization: 1 } });
