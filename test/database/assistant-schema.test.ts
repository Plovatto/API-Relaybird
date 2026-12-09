import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { scoped } from '../../src/database/scoped.js';
import {
  answerCache,
  assistantSettings,
  auditEvents,
  organizations,
  usageCounters,
} from '../../src/database/schema/index.js';
import { buildAuditEvent } from '../helpers/audit-rows.js';
import {
  buildAnswerCacheRow,
  buildAssistantSettings,
  buildUsageCounter,
} from '../helpers/assistant-rows.js';
import { buildOrganization } from '../helpers/identity-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  await testDb.db.insert(organizations).values([orgA, orgB]);
  return { db: testDb.db, orgA, orgB };
};

describe('assistant schema on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it.each([0.5, 0.65, 0.9])('RF-AI-01 the threshold CHECK accepts %s', async (threshold) => {
    const { db, orgA } = await openDb();

    const [row] = await db
      .insert(assistantSettings)
      .values(buildAssistantSettings(orgA.id, { similarityThreshold: threshold }))
      .returning();

    expect(row?.similarityThreshold).toBe(threshold);
  });

  it.each([0.49, 0.91])('RF-AI-01 the threshold CHECK rejects %s', async (threshold) => {
    const { db, orgA } = await openDb();

    await expect(
      db
        .insert(assistantSettings)
        .values(buildAssistantSettings(orgA.id, { similarityThreshold: threshold })),
    ).rejects.toThrow();
  });

  it.each([
    ['tone', { tone: 'sarcastic' }],
    ['empty name', { name: '' }],
    ['name length', { name: 'x'.repeat(41) }],
    ['extra instructions length', { extraInstructions: 'x'.repeat(501) }],
  ])('RF-AI-01 the %s CHECK rejects an invalid value', async (_name, overrides) => {
    const { db, orgA } = await openDb();

    await expect(
      db
        .insert(assistantSettings)
        .values({ ...buildAssistantSettings(orgA.id), ...overrides } as never),
    ).rejects.toThrow();
  });

  it('RF-AI-01 stores the localized welcome and fallback texts as given', async () => {
    const { db, orgA } = await openDb();
    const welcome = { pt: 'Oi', en: 'Hi' };

    const [row] = await db
      .insert(assistantSettings)
      .values(buildAssistantSettings(orgA.id, { welcome }))
      .returning();

    expect(row?.welcome).toEqual(welcome);
    expect(row?.extraInstructions).toBe('');
  });

  it('RF-AI-11 the database rejects a second cache row for the same organization, question and kb version', async () => {
    const { db, orgA } = await openDb();
    await db.insert(answerCache).values(buildAnswerCacheRow(orgA.id));

    await expect(db.insert(answerCache).values(buildAnswerCacheRow(orgA.id))).rejects.toThrow();
    await expect(
      db.insert(answerCache).values(buildAnswerCacheRow(orgA.id, { kbVersion: 2 })),
    ).resolves.toBeDefined();
  });

  it('RF-AI-11 the same question hash is cached independently per organization', async () => {
    const { db, orgA, orgB } = await openDb();
    await db.insert(answerCache).values(buildAnswerCacheRow(orgA.id));

    await expect(
      db.insert(answerCache).values(buildAnswerCacheRow(orgB.id)),
    ).resolves.toBeDefined();
  });

  it('RF-AI-14 a new usage counter starts at zero', async () => {
    const { db, orgA } = await openDb();

    const [row] = await db.insert(usageCounters).values(buildUsageCounter(orgA.id)).returning();

    expect(row).toMatchObject({ aiMessages: 0, tokensIn: 0, tokensOut: 0 });
  });

  it.each(['2026-1', '2026-001', 'May 2026', '2026-05-01'])(
    'RF-AI-14 the usage period CHECK rejects %s',
    async (period) => {
      const { db, orgA } = await openDb();

      await expect(
        db.insert(usageCounters).values(buildUsageCounter(orgA.id, { period })),
      ).rejects.toThrow();
    },
  );

  it('RF-AI-14 the database rejects a second counter for the same organization and period', async () => {
    const { db, orgA } = await openDb();
    await db.insert(usageCounters).values(buildUsageCounter(orgA.id));

    await expect(db.insert(usageCounters).values(buildUsageCounter(orgA.id))).rejects.toThrow();
    await expect(
      db.insert(usageCounters).values(buildUsageCounter(orgA.id, { period: '2026-06' })),
    ).resolves.toBeDefined();
  });

  it('RF-AI-14 the usage counter CHECK rejects a negative count', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(usageCounters).values(buildUsageCounter(orgA.id, { aiMessages: -1 })),
    ).rejects.toThrow();
  });

  it('RN-01 scoped selects on assistant settings, cache and usage never return another organization rows', async () => {
    const { db, orgA, orgB } = await openDb();
    await db
      .insert(assistantSettings)
      .values([buildAssistantSettings(orgA.id), buildAssistantSettings(orgB.id)]);
    await db
      .insert(answerCache)
      .values([buildAnswerCacheRow(orgA.id), buildAnswerCacheRow(orgB.id)]);
    await db.insert(usageCounters).values([buildUsageCounter(orgA.id), buildUsageCounter(orgB.id)]);

    const settingsInA = await scoped(db, orgA.id).select(assistantSettings);
    const cacheInA = await scoped(db, orgA.id).select(answerCache);
    const usageInA = await scoped(db, orgA.id).select(usageCounters);

    expect(settingsInA.map((row) => row.organizationId)).toEqual([orgA.id]);
    expect(cacheInA.map((row) => row.organizationId)).toEqual([orgA.id]);
    expect(usageInA.map((row) => row.organizationId)).toEqual([orgA.id]);
  });

  it('RF-ORG-10 organization purge cascades assistant settings, cache and usage counters', async () => {
    const { db, orgA } = await openDb();
    await db.insert(assistantSettings).values(buildAssistantSettings(orgA.id));
    await db.insert(answerCache).values(buildAnswerCacheRow(orgA.id));
    await db.insert(usageCounters).values(buildUsageCounter(orgA.id));

    await db.delete(organizations).where(eq(organizations.id, orgA.id));

    expect(await db.select().from(assistantSettings)).toEqual([]);
    expect(await db.select().from(answerCache)).toEqual([]);
    expect(await db.select().from(usageCounters)).toEqual([]);
  });

  it('SEG-09 the audit CHECK accepts assistant.updated', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(auditEvents).values(buildAuditEvent(orgA.id, { type: 'assistant.updated' })),
    ).resolves.toBeDefined();
  });

  it('RF-AI-15 is_demo defaults to false when the column is not given', async () => {
    const { db } = await openDb();
    const id = '0195c0de-0000-7000-8000-000000000001';

    await db.execute(
      sql`INSERT INTO organizations (id, name, slug) VALUES (${id}, 'Legacy', 'legacy')`,
    );

    const [row] = await db.select().from(organizations).where(eq(organizations.id, id));
    expect(row?.isDemo).toBe(false);
  });
});
