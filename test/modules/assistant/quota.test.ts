import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { organizations, usageCounters } from '../../../src/database/schema/index.js';
import {
  addTokens,
  getUsage,
  refundAiMessage,
  reserveAiMessage,
  usagePeriod,
} from '../../../src/modules/assistant/quota.js';
import { buildUsageCounter } from '../../helpers/assistant-rows.js';
import { buildOrganization } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const may = new Date('2026-05-10T12:00:00Z');

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [free, pro, other] = [
    buildOrganization(),
    buildOrganization({ plan: 'pro' }),
    buildOrganization(),
  ];
  await testDb.db.insert(organizations).values([free, pro, other]);
  return { db: testDb.db, free, pro, other };
};

const countersOf = async (db: Awaited<ReturnType<typeof openDb>>['db'], organizationId: string) =>
  db.select().from(usageCounters).where(eq(usageCounters.organizationId, organizationId));

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('usagePeriod', () => {
  it('RN-12 is the UTC year and month', () => {
    expect(usagePeriod(new Date('2026-05-31T23:59:59Z'))).toBe('2026-05');
    expect(usagePeriod(new Date('2026-06-01T00:00:00Z'))).toBe('2026-06');
    expect(usagePeriod(new Date('2026-12-31T23:30:00-03:00'))).toBe('2027-01');
  });
});

describe('monthly AI quota', { timeout: PGLITE_TIMEOUT_MS }, () => {
  it('RF-AI-14 the 101st AI reply of a Free organization in a month is refused', async () => {
    const { db, free } = await openDb();
    await db.insert(usageCounters).values(buildUsageCounter(free.id, { aiMessages: 99 }));

    expect(await reserveAiMessage(db, free.id, may)).toBe(true);
    expect(await reserveAiMessage(db, free.id, may)).toBe(false);
    expect(await getUsage(db, free.id, may)).toEqual({ used: 100, limit: 100 });
  });

  it('RF-AI-14 a first reservation creates the counter row', async () => {
    const { db, free } = await openDb();

    expect(await reserveAiMessage(db, free.id, may)).toBe(true);

    expect(only(await countersOf(db, free.id))).toMatchObject({
      period: '2026-05',
      aiMessages: 1,
    });
  });

  it('RF-AI-14 Pro allows 2000 replies a month', async () => {
    const { db, pro } = await openDb();
    await db.insert(usageCounters).values(buildUsageCounter(pro.id, { aiMessages: 1999 }));

    expect(await reserveAiMessage(db, pro.id, may)).toBe(true);
    expect(await reserveAiMessage(db, pro.id, may)).toBe(false);
    expect(await getUsage(db, pro.id, may)).toEqual({ used: 2000, limit: 2000 });
  });

  it('RF-AI-14 an unknown organization cannot reserve', async () => {
    const { db } = await openDb();

    expect(await reserveAiMessage(db, '019a0000-0000-7000-8000-000000000000', may)).toBe(false);
  });

  it('RN-12 a refund gives the reservation back', async () => {
    const { db, free } = await openDb();
    await db.insert(usageCounters).values(buildUsageCounter(free.id, { aiMessages: 100 }));

    expect(await reserveAiMessage(db, free.id, may)).toBe(false);
    await refundAiMessage(db, free.id, may);

    expect((await getUsage(db, free.id, may)).used).toBe(99);
    expect(await reserveAiMessage(db, free.id, may)).toBe(true);
  });

  it('RN-12 a refund never goes below zero', async () => {
    const { db, free } = await openDb();

    await refundAiMessage(db, free.id, may);
    await reserveAiMessage(db, free.id, may);
    await refundAiMessage(db, free.id, may);
    await refundAiMessage(db, free.id, may);

    expect((await getUsage(db, free.id, may)).used).toBe(0);
  });

  it('RN-13 a new month starts at 0 without a job', async () => {
    const { db, free } = await openDb();
    await db.insert(usageCounters).values(buildUsageCounter(free.id, { aiMessages: 100 }));
    const june = new Date('2026-06-01T00:00:00Z');

    expect(await reserveAiMessage(db, free.id, may)).toBe(false);
    expect(await getUsage(db, free.id, june)).toEqual({ used: 0, limit: 100 });
    expect(await reserveAiMessage(db, free.id, june)).toBe(true);
    expect(await getUsage(db, free.id, may)).toEqual({ used: 100, limit: 100 });
  });

  it('RF-AI-14 two parallel reservations at limit minus one let exactly one pass', async () => {
    const { db, free } = await openDb();
    await db.insert(usageCounters).values(buildUsageCounter(free.id, { aiMessages: 99 }));

    const results = await Promise.all([
      reserveAiMessage(db, free.id, may),
      reserveAiMessage(db, free.id, may),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await getUsage(db, free.id, may)).used).toBe(100);
  });

  it('RN-01 usage of one organization never counts for another', async () => {
    const { db, free, other } = await openDb();
    await db.insert(usageCounters).values(buildUsageCounter(free.id, { aiMessages: 100 }));

    expect(await reserveAiMessage(db, other.id, may)).toBe(true);
    await refundAiMessage(db, other.id, may);
    await addTokens(db, other.id, may, { tokensIn: 7, tokensOut: 3 });

    expect(await getUsage(db, free.id, may)).toEqual({ used: 100, limit: 100 });
    expect(only(await countersOf(db, free.id))).toMatchObject({ tokensIn: 0, tokensOut: 0 });
  });

  it('RF-AI-14 tokens accumulate in the month counter', async () => {
    const { db, free } = await openDb();
    await reserveAiMessage(db, free.id, may);

    await addTokens(db, free.id, may, { tokensIn: 120, tokensOut: 30 });
    await addTokens(db, free.id, may, { tokensIn: 80, tokensOut: 20 });

    expect(only(await countersOf(db, free.id))).toMatchObject({
      aiMessages: 1,
      tokensIn: 200,
      tokensOut: 50,
    });
  });
});
