import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { rankByCosineDistance } from '../test/helpers/vector-roundtrip.js';
import { createPgTestDb } from './helpers/pg-test-db.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createPgTestDb();
  closers.push(testDb.close);
  return testDb;
};

describe('database migrations on real Postgres', () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RNF-10 applies the migrations a second time without error', async () => {
    const { db, migrate } = await openDb();

    await expect(migrate()).resolves.toBeUndefined();

    const extensions = await db.execute(
      sql`SELECT extname FROM pg_extension WHERE extname = 'vector'`,
    );
    expect(extensions.rows).toEqual([{ extname: 'vector' }]);
  });

  it('RNF-10 creates the jobs table with its index and rejects an invalid status', async () => {
    const { db, migrate } = await openDb();
    await migrate();

    const indexes = await db.execute(
      sql`SELECT indexname FROM pg_indexes WHERE tablename = 'jobs' AND schemaname = current_schema()`,
    );
    expect(indexes.rows.map((row) => row['indexname'])).toContain('jobs_status_run_at_idx');
    await expect(
      db.execute(
        sql`INSERT INTO jobs (id, type, payload, status) VALUES (gen_random_uuid(), 't', '{}', 'bogus')`,
      ),
    ).rejects.toThrow();
  });

  it('RNF-10 supports the vector type with cosine distance ordering', async () => {
    const { db } = await openDb();

    const ranked = await rankByCosineDistance(db, [1, 0, 0]);

    expect(ranked.map((row) => row.id)).toEqual([1, 3, 2]);
    expect(Number(ranked[0]?.distance)).toBeCloseTo(0, 5);
    expect(Number(ranked[1]?.distance)).toBeCloseTo(1 - 1 / Math.SQRT2, 5);
    expect(Number(ranked[2]?.distance)).toBeCloseTo(1, 5);
  });

  it('RNF-10 keeps each test inside its own temporary schema', async () => {
    const first = await openDb();
    const second = await openDb();

    await rankByCosineDistance(first.db, [1, 0, 0]);

    const tables = await second.db.execute(sql`SELECT to_regclass('vector_items') AS found`);
    expect(tables.rows).toEqual([{ found: null }]);
    expect(first.schemaName).not.toBe(second.schemaName);
  });
});
