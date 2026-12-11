import { afterEach, describe, expect, it } from 'vitest';
import { RETENTION_LOCK_NAME } from '../src/config/retention.js';
import { createPool } from '../src/database/client.js';
import { createAdvisoryLock } from '../src/modules/retention/index.js';

const closers: (() => Promise<void>)[] = [];

const openPool = () => {
  const url = process.env['DATABASE_URL_TEST'];
  if (url === undefined || url === '') {
    throw new Error('DATABASE_URL_TEST must be set to run the Postgres integration tests');
  }
  const pool = createPool(url, { max: 2 });
  closers.push(() => pool.end());
  return pool;
};

describe('retention advisory lock on real Postgres', () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('PRIV-05 a second run ends at once while the first holds the lock and gets it after the release', async () => {
    const first = createAdvisoryLock(openPool(), RETENTION_LOCK_NAME);
    const second = createAdvisoryLock(openPool(), RETENTION_LOCK_NAME);

    const held = await first.acquire();
    expect(held).toBeDefined();
    expect(await second.acquire()).toBeUndefined();

    await held?.release();

    const next = await second.acquire();
    expect(next).toBeDefined();
    await next?.release();
  });
});
