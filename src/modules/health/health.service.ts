import { sql } from 'drizzle-orm';
import { HEALTH_DATABASE_TIMEOUT_MS, STORAGE_HEALTH_TIMEOUT_MS } from '../../config/limits.js';
import type { Database } from '../../database/client.js';
import type { ObjectStorage } from '../../storage/index.js';
import type { HealthResponse } from './health.model.js';

const isUp = async (probe: () => Promise<unknown>, timeoutMs: number): Promise<boolean> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('health check timed out'));
    }, timeoutMs);
  });
  try {
    const result = await Promise.race([probe(), timeout]);
    return result !== false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export const checkHealth = async (
  db: Database,
  storage: ObjectStorage,
  timeoutMs: number = HEALTH_DATABASE_TIMEOUT_MS,
  storageTimeoutMs: number = STORAGE_HEALTH_TIMEOUT_MS,
): Promise<HealthResponse> => {
  const [databaseUp, storageUp] = await Promise.all([
    isUp(() => db.execute(sql`SELECT 1`), timeoutMs),
    isUp(() => storage.check(), storageTimeoutMs),
  ]);
  return {
    status: databaseUp && storageUp ? 'ok' : 'degraded',
    checks: { database: databaseUp ? 'up' : 'down', storage: storageUp ? 'up' : 'down' },
  };
};
