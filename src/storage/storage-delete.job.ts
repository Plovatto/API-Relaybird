import type { JobHandler } from '../jobs/index.js';
import { z } from '../lib/zod.js';
import { ORGANIZATION_KEY_ROOT } from './keys.js';
import type { ObjectStorage } from './types.js';

export const STORAGE_DELETE_JOB = 'storage.delete';

const StorageDeletePayloadSchema = z.object({
  key: z.string().startsWith(ORGANIZATION_KEY_ROOT).max(1024),
});

export const createStorageDeleteHandler =
  (storage: ObjectStorage): JobHandler =>
  async (job) => {
    const { key } = StorageDeletePayloadSchema.parse(job.payload);
    await storage.delete(key);
  };
