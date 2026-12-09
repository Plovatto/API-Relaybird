import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { platformUsage } from '../../src/database/schema/platform-usage.js';
import { nextUtcMidnight, reserveEmbedCalls } from '../../src/llm/embedding-guard.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import { only } from '../helpers/rows.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  return testDb.db;
};

const usedOn = async (db: Awaited<ReturnType<typeof openDb>>, day: string) =>
  only(await db.select().from(platformUsage).where(eq(platformUsage.day, day))).embedCalls;

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('nextUtcMidnight', () => {
  it('SEG-11 returns the next 00:00 UTC', () => {
    expect(nextUtcMidnight(new Date('2026-03-10T15:30:00Z')).toISOString()).toBe(
      '2026-03-11T00:00:00.000Z',
    );
    expect(nextUtcMidnight(new Date('2026-12-31T23:59:59Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });
});

describe('reserveEmbedCalls', { timeout: PGLITE_TIMEOUT_MS }, () => {
  const noon = new Date('2026-03-10T12:00:00Z');

  it('SEG-11 the embedding guard reserves within PLATFORM_DAILY_EMBED_LIMIT', async () => {
    const db = await openDb();

    expect(await reserveEmbedCalls(db, 60, noon, 100)).toBe(true);
    expect(await reserveEmbedCalls(db, 40, noon, 100)).toBe(true);
    expect(await usedOn(db, '2026-03-10')).toBe(100);
  });

  it('SEG-11 the embedding guard refuses a batch past PLATFORM_DAILY_EMBED_LIMIT', async () => {
    const db = await openDb();
    await reserveEmbedCalls(db, 80, noon, 100);

    expect(await reserveEmbedCalls(db, 21, noon, 100)).toBe(false);
    expect(await usedOn(db, '2026-03-10')).toBe(80);
  });

  it('SEG-11 a first batch larger than the limit is refused without a row', async () => {
    const db = await openDb();

    expect(await reserveEmbedCalls(db, 101, noon, 100)).toBe(false);
    expect(await db.select().from(platformUsage)).toHaveLength(0);
  });

  it('SEG-11 a new UTC day starts at 0', async () => {
    const db = await openDb();
    await reserveEmbedCalls(db, 100, new Date('2026-03-10T23:59:59Z'), 100);

    expect(await reserveEmbedCalls(db, 100, new Date('2026-03-11T00:00:00Z'), 100)).toBe(true);
    expect(await usedOn(db, '2026-03-10')).toBe(100);
    expect(await usedOn(db, '2026-03-11')).toBe(100);
  });

  it('SEG-11 parallel reservations never pass the limit', async () => {
    const db = await openDb();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => reserveEmbedCalls(db, 30, noon, 100)),
    );

    expect(results.filter(Boolean)).toHaveLength(3);
    expect(await usedOn(db, '2026-03-10')).toBe(90);
  });
});
