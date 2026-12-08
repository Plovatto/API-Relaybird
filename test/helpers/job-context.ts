import { v7 as uuidv7 } from 'uuid';
import type { JobContext } from '../../src/jobs/index.js';

export const buildJobContext = (
  type: string,
  payload: Record<string, unknown>,
  overrides: Partial<JobContext> = {},
): JobContext => ({
  id: uuidv7(),
  type,
  payload,
  attempt: 0,
  maxAttempts: 4,
  isFinalAttempt: false,
  extendLease: () => Promise.resolve(true),
  ...overrides,
});
