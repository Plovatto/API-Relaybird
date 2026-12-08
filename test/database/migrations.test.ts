import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../../src/database/migrate.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import { rankByCosineDistance } from '../helpers/vector-roundtrip.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  return testDb.db;
};

describe('database migrations on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RNF-10 applies the migrations a second time without error', async () => {
    const db = await openDb();

    await expect(migrate(db, { migrationsFolder })).resolves.toBeUndefined();

    const extensions = await db.execute(
      sql`SELECT extname FROM pg_extension WHERE extname = 'vector'`,
    );
    expect(extensions.rows).toEqual([{ extname: 'vector' }]);
  });

  it('RNF-10 creates the jobs table with its index and rejects an invalid status', async () => {
    const db = await openDb();
    await migrate(db, { migrationsFolder });

    const indexes = await db.execute(
      sql`SELECT indexname FROM pg_indexes WHERE tablename = 'jobs'`,
    );
    expect(indexes.rows.map((row) => row['indexname'])).toContain('jobs_status_run_at_idx');
    await expect(
      db.execute(
        sql`INSERT INTO jobs (id, type, payload, status) VALUES (gen_random_uuid(), 't', '{}', 'bogus')`,
      ),
    ).rejects.toThrow();
  });

  it('RNF-10 supports the vector type with cosine distance ordering', async () => {
    const db = await openDb();

    const ranked = await rankByCosineDistance(db, [1, 0, 0]);

    expect(ranked.map((row) => row.id)).toEqual([1, 3, 2]);
    expect(Number(ranked[0]?.distance)).toBeCloseTo(0, 5);
    expect(Number(ranked[1]?.distance)).toBeCloseTo(1 - 1 / Math.SQRT2, 5);
    expect(Number(ranked[2]?.distance)).toBeCloseTo(1, 5);
  });

  it('RNF-10 gives every test its own isolated database', async () => {
    const first = await openDb();
    const second = await openDb();

    await rankByCosineDistance(first, [1, 0, 0]);

    const tables = await second.execute(sql`SELECT to_regclass('vector_items') AS found`);
    expect(tables.rows).toEqual([{ found: null }]);
  });
});
