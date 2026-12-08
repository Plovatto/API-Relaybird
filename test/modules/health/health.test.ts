import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HEALTH_DATABASE_TIMEOUT_MS } from '../../../src/config/limits.js';
import { checkHealth } from '../../../src/modules/health/health.service.js';
import { MemoryStorage } from '../../../src/storage/index.js';
import type { ObjectStorage } from '../../../src/storage/index.js';
import { buildTestApp } from '../../fixtures/app.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

describe('health', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('RNF-12 health answers 200 with the database up', async () => {
    const response = await request(buildTestApp()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', checks: { database: 'up', storage: 'up' } });
  });

  it(
    'RNF-12 health answers 503 with the database down',
    async () => {
      const closed = await createTestDb();
      await closed.close();

      const response = await request(buildTestApp({ db: closed.db })).get('/health');

      expect(response.status).toBe(503);
      expect(response.body).toEqual({
        status: 'degraded',
        checks: { database: 'down', storage: 'up' },
      });
    },
    PGLITE_TIMEOUT_MS,
  );

  it(
    'RNF-12 health reports the database down when the query hangs past the timeout',
    async () => {
      const { db, close } = await createTestDb();
      vi.spyOn(db, 'execute').mockReturnValue(new Promise(() => undefined) as never);
      vi.useFakeTimers();

      const pending = checkHealth(db, new MemoryStorage());
      await vi.advanceTimersByTimeAsync(HEALTH_DATABASE_TIMEOUT_MS);

      await expect(pending).resolves.toEqual({
        status: 'degraded',
        checks: { database: 'down', storage: 'up' },
      });
      vi.useRealTimers();
      await close();
    },
    PGLITE_TIMEOUT_MS,
  );

  it('RNF-12 health reports storage down with 200 degraded', async () => {
    const storage: ObjectStorage = Object.assign(new MemoryStorage(), {
      check: () => Promise.resolve(false),
    });

    const response = await request(buildTestApp({ storage })).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'degraded',
      checks: { database: 'up', storage: 'down' },
    });
  });

  it('RNF-12 health reports storage down when the check throws', async () => {
    const storage: ObjectStorage = Object.assign(new MemoryStorage(), {
      check: () => Promise.reject(new Error('unreachable')),
    });

    const response = await request(buildTestApp({ storage })).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ checks: { storage: 'down' } });
  });

  it('RNF-12 health is not counted by the global rate limit', async () => {
    const app = buildTestApp({ rateLimit: { windowMs: 60_000, limit: 1 } });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      statuses.push((await request(app).get('/health')).status);
    }

    expect(statuses).toEqual([200, 200, 200, 200]);
    await request(app).get('/nope');
    expect((await request(app).get('/nope')).status).toBe(429);
  });
});
