import type { Pool } from 'pg';

interface RetentionLockHandle {
  release: () => Promise<void>;
}

export interface RetentionLock {
  acquire: () => Promise<RetentionLockHandle | undefined>;
}

export const createAdvisoryLock = (pool: Pool, name: string): RetentionLock => ({
  acquire: async () => {
    const client = await pool.connect();
    try {
      const result = await client.query<{ locked: boolean }>(
        'select pg_try_advisory_lock(hashtext($1)) as locked',
        [name],
      );
      if (result.rows[0]?.locked !== true) {
        client.release();
        return undefined;
      }
    } catch (error) {
      client.release(true);
      throw error;
    }
    return {
      release: async () => {
        try {
          await client.query('select pg_advisory_unlock(hashtext($1))', [name]);
          client.release();
        } catch {
          client.release(true);
        }
      },
    };
  },
});
