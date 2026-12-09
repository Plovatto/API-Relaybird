import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { platformUsage } from '../src/database/schema/platform-usage.js';
import { reservePlatformCalls } from '../src/llm/platform-guard.js';
import { createPgTestDb } from './helpers/pg-test-db.js';

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('reservePlatformCalls on Postgres', () => {
  it('SEG-11 reservations from separate connections never pass the limit', async () => {
    const testDb = await createPgTestDb();
    closers.push(testDb.close);
    const now = new Date('2026-03-10T12:00:00Z');
    const connections = Array.from({ length: 6 }, () => testDb.connect());

    const results = await Promise.all(
      connections.map((connection) => reservePlatformCalls(connection, 'embedCalls', 30, now, 100)),
    );

    expect(results.filter(Boolean)).toHaveLength(3);
    const rows = await testDb.db
      .select()
      .from(platformUsage)
      .where(eq(platformUsage.day, '2026-03-10'));
    expect(rows[0]?.embedCalls).toBe(90);
  });
});
