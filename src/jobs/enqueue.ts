import { v7 as uuidv7 } from 'uuid';
import { JOB_QUEUE } from '../config/limits.js';
import type { Database } from '../database/client.js';
import { jobs } from '../database/schema/index.js';
import { signalJobEnqueued } from './signal.js';

export interface EnqueueInput {
  type: string;
  payload: Record<string, unknown>;
  runAt?: Date;
  maxAttempts?: number;
}

export const enqueue = async (
  db: Database,
  { type, payload, runAt = new Date(), maxAttempts = JOB_QUEUE.defaultMaxAttempts }: EnqueueInput,
): Promise<string> => {
  const id = uuidv7();
  await db.insert(jobs).values({ id, type, payload, runAt, maxAttempts });
  signalJobEnqueued();
  return id;
};
