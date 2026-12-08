import { sql } from 'drizzle-orm';
import { HEALTH_DATABASE_TIMEOUT_MS } from '../../config/limits.js';
import type { Database } from '../../database/client.js';
import type { HealthResponse } from './health.model.js';

const isDatabaseUp = async (db: Database, timeoutMs: number): Promise<boolean> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('database health check timed out'));
    }, timeoutMs);
  });
  try {
    await Promise.race([db.execute(sql`SELECT 1`), timeout]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export const checkHealth = async (
  db: Database,
  timeoutMs: number = HEALTH_DATABASE_TIMEOUT_MS,
): Promise<HealthResponse> => {
  const database = (await isDatabaseUp(db, timeoutMs)) ? 'up' : 'down';
  return { status: database === 'up' ? 'ok' : 'degraded', checks: { database } };
};
