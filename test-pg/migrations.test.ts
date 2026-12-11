import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  answerCache,
  assistantSettings,
  citations,
  conversations,
  memberships,
  messages,
  organizations,
  unansweredQuestions,
  usageCounters,
  users,
  visitors,
  widgetSettings,
} from '../src/database/schema/index.js';
import {
  buildAnswerCacheRow,
  buildAssistantSettings,
  buildUsageCounter,
} from '../test/helpers/assistant-rows.js';
import { buildMembership, buildOrganization, buildUser } from '../test/helpers/identity-rows.js';
import { rankByCosineDistance } from '../test/helpers/vector-roundtrip.js';
import {
  buildCitation,
  buildConversation,
  buildMessage,
  buildUnansweredQuestion,
  buildVisitor,
  buildWidgetSettings,
} from '../test/helpers/widget-rows.js';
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

  it('RN-02 the database rejects a second owner in the same organization', async () => {
    const { db } = await openDb();
    const [first, second] = [buildUser(), buildUser()];
    const organization = buildOrganization();
    await db.insert(users).values([first, second]);
    await db.insert(organizations).values(organization);
    await db.insert(memberships).values(buildMembership(organization.id, first.id, 'owner'));

    await expect(
      db.insert(memberships).values(buildMembership(organization.id, second.id, 'owner')),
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

  it('RF-DOC-06 creates the HNSW and GIN indexes on chunks', async () => {
    const { db, migrate } = await openDb();
    await migrate();

    const indexes = await db.execute(
      sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'chunks' AND schemaname = current_schema()`,
    );

    const definitions = indexes.rows.map((row) => String(row['indexdef']));
    expect(
      definitions.some((definition) => /USING hnsw .*vector_cosine_ops/.test(definition)),
    ).toBe(true);
    expect(definitions.some((definition) => /USING gin \(search_tsv\)/.test(definition))).toBe(
      true,
    );
  });

  it('RF-AI-01 the assistant tables enforce their CHECKs, keys and cascade on real Postgres', async () => {
    const { db } = await openDb();
    const [organization, other] = [buildOrganization(), buildOrganization()];
    await db.insert(organizations).values([organization, other]);
    await db.insert(assistantSettings).values(buildAssistantSettings(organization.id));
    await db.insert(answerCache).values(buildAnswerCacheRow(organization.id));
    await db.insert(usageCounters).values(buildUsageCounter(organization.id));

    await expect(
      db
        .insert(assistantSettings)
        .values(buildAssistantSettings(other.id, { similarityThreshold: 0.49 })),
    ).rejects.toThrow();
    await expect(
      db.insert(answerCache).values(buildAnswerCacheRow(organization.id)),
    ).rejects.toThrow();
    await expect(
      db.insert(usageCounters).values(buildUsageCounter(organization.id, { period: '2026-1' })),
    ).rejects.toThrow();

    await db.delete(organizations).where(eq(organizations.id, organization.id));

    expect(await db.select().from(assistantSettings)).toEqual([]);
    expect(await db.select().from(answerCache)).toEqual([]);
    expect(await db.select().from(usageCounters)).toEqual([]);
  });

  it('RF-WID-01 the widget tables enforce their CHECKs, keys, open conversation index and cascade on real Postgres', async () => {
    const { db } = await openDb();
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);
    await db.insert(widgetSettings).values(buildWidgetSettings(organization.id));
    const visitor = buildVisitor(organization.id);
    await db.insert(visitors).values(visitor);
    const conversation = buildConversation(organization.id, visitor.id);
    await db.insert(conversations).values(conversation);
    const message = buildMessage(organization.id, conversation.id, { clientId: 'c-1' });
    await db.insert(messages).values(message);
    await db.insert(citations).values(buildCitation(organization.id, message.id));
    await db
      .insert(unansweredQuestions)
      .values(buildUnansweredQuestion(organization.id, message.id));

    await expect(
      db.insert(widgetSettings).values(buildWidgetSettings(organization.id, { color: 'blue' })),
    ).rejects.toThrow();
    await expect(
      db.insert(visitors).values(buildVisitor(organization.id, { email: 'ana@example.com' })),
    ).rejects.toThrow();
    await expect(
      db.insert(conversations).values(buildConversation(organization.id, visitor.id)),
    ).rejects.toThrow();
    await expect(
      db
        .insert(messages)
        .values(buildMessage(organization.id, conversation.id, { clientId: 'c-1' })),
    ).rejects.toThrow();

    await db
      .update(conversations)
      .set({ status: 'closed', closedBy: 'visitor' })
      .where(eq(conversations.id, conversation.id));
    await expect(
      db.insert(conversations).values(buildConversation(organization.id, visitor.id)),
    ).resolves.toBeDefined();

    await db.delete(organizations).where(eq(organizations.id, organization.id));

    expect(await db.select().from(widgetSettings)).toEqual([]);
    expect(await db.select().from(visitors)).toEqual([]);
    expect(await db.select().from(conversations)).toEqual([]);
    expect(await db.select().from(messages)).toEqual([]);
    expect(await db.select().from(citations)).toEqual([]);
    expect(await db.select().from(unansweredQuestions)).toEqual([]);
  });

  it('RF-HUM-03 the human handoff migration creates the partial indexes and the exports table', async () => {
    const { db } = await openDb();

    const indexes = await db.execute(
      sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'conversations' AND schemaname = current_schema()`,
    );
    const definitions = new Map(
      indexes.rows.map((row) => [String(row['indexname']), String(row['indexdef'])]),
    );
    expect(definitions.get('conversations_assigned_to_idx')).toContain("status = 'assigned'");
    expect(definitions.get('conversations_status_last_message_at_open_idx')).toContain(
      "status <> 'closed'",
    );
    expect(definitions.has('conversations_organization_id_created_at_idx')).toBe(true);
    const exportColumns = await db.execute(
      sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'exports' AND table_schema = current_schema()`,
    );
    expect(exportColumns.rows).toHaveLength(14);
  });

  it('RF-DASH-01 the billing and webhook migration creates its indexes', async () => {
    const { db } = await openDb();

    const result = await db.execute(
      sql`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename IN ('organizations', 'unanswered_questions', 'webhook_endpoints', 'webhook_deliveries')`,
    );

    const definitions = new Map(
      result.rows.map((row) => [String(row['indexname']), String(row['indexdef'])]),
    );
    expect(definitions.get('organizations_stripe_customer_id_idx')).toContain(
      'stripe_customer_id IS NOT NULL',
    );
    expect(definitions.has('unanswered_questions_message_id_idx')).toBe(true);
    expect(definitions.has('webhook_endpoints_organization_id_created_at_idx')).toBe(true);
    expect(definitions.has('webhook_deliveries_endpoint_id_created_at_idx')).toBe(true);
    expect(definitions.has('webhook_deliveries_organization_id_created_at_idx')).toBe(true);
  });
});
