import type { Env } from '../config/env.js';
import { MemoryStorage } from './memory-storage.js';
import { createR2Client, R2Storage } from './r2-storage.js';
import type { ObjectStorage } from './types.js';

export const createStorage = (env: Env): ObjectStorage => {
  if (env.STORAGE_DRIVER === 'memory') {
    return new MemoryStorage();
  }
  const client = createR2Client({
    accountId: env.R2_ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucket: env.R2_BUCKET_NAME,
    endpoint: env.R2_ENDPOINT,
  });
  return new R2Storage(client, env.R2_BUCKET_NAME);
};
