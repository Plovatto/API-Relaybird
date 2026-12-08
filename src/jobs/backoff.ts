import { JOB_QUEUE, type JobQueueConfig } from '../config/limits.js';

export type RandomSource = () => number;

export const computeBackoffMs = (
  attempt: number,
  random: RandomSource = Math.random,
  config: Pick<JobQueueConfig, 'backoffBaseMs' | 'backoffCapMs' | 'backoffJitter'> = JOB_QUEUE,
): number => {
  const exponent = Math.max(attempt - 1, 0);
  const base = Math.min(config.backoffBaseMs * 2 ** exponent, config.backoffCapMs);
  const jitterFactor = 1 + (random() * 2 - 1) * config.backoffJitter;
  return Math.min(Math.round(base * jitterFactor), config.backoffCapMs);
};
