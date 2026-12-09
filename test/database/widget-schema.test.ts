import { eq, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { ANSWER_OUTCOMES } from '../../src/config/assistant.js';
import { scoped } from '../../src/database/scoped.js';
import {
  auditEvents,
  chunks,
  citations,
  CONVERSATION_CLOSERS,
  conversations,
  documents,
  HANDOFF_REASONS,
  memberships,
  MESSAGE_AUTHOR_TYPES,
  messages,
  organizations,
  unansweredQuestions,
  users,
  visitors,
  widgetSettings,
} from '../../src/database/schema/index.js';
import { buildAuditEvent } from '../helpers/audit-rows.js';
import { buildMembership, buildOrganization, buildUser } from '../helpers/identity-rows.js';
import { buildChunk, buildDocument } from '../helpers/knowledge-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import {
  buildCitation,
  buildConversation,
  buildMessage,
  buildUnansweredQuestion,
  buildVisitor,
  buildWidgetSettings,
} from '../helpers/widget-rows.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  await testDb.db.insert(organizations).values([orgA, orgB]);
  return { db: testDb.db, orgA, orgB };
};

type Db = Awaited<ReturnType<typeof openDb>>['db'];

const seedConversation = async (db: Db, organizationId: string) => {
  const visitor = buildVisitor(organizationId);
  await db.insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id);
  await db.insert(conversations).values(conversation);
  const message = buildMessage(organizationId, conversation.id);
  await db.insert(messages).values(message);
  return { visitor, conversation, message };
};

describe('widget schema on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RF-WID-01 the migration creates the six widget tables', async () => {
    const { db } = await openDb();

    const found = await db.execute(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('widget_settings', 'visitors', 'conversations', 'messages', 'citations', 'unanswered_questions')`,
    );

    expect(found.rows).toHaveLength(6);
  });

  it('RF-WID-01 widget settings start with the default color, side, switches and no domains', async () => {
    const { db, orgA } = await openDb();

    const [row] = await db.insert(widgetSettings).values(buildWidgetSettings(orgA.id)).returning();

    expect(row).toMatchObject({
      color: '#2563eb',
      position: 'right',
      launcherLabel: null,
      allowedDomains: [],
      testMode: false,
      hideBadge: false,
    });
  });

  it.each([
    ['color without hash', { color: '2563eb' }],
    ['color in uppercase', { color: '#2563EB' }],
    ['short color', { color: '#2563e' }],
    ['non hexadecimal color', { color: '#2563eg' }],
    ['position', { position: 'center' }],
    ['empty launcher label', { launcherLabel: '' }],
    ['long launcher label', { launcherLabel: 'x'.repeat(31) }],
  ])('RF-WID-08 the %s CHECK rejects an invalid value', async (_name, overrides) => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(widgetSettings).values({ ...buildWidgetSettings(orgA.id), ...overrides } as never),
    ).rejects.toThrow();
  });

  it('RF-WID-08 the launcher label accepts 30 characters and the left side', async () => {
    const { db, orgA } = await openDb();

    const [row] = await db
      .insert(widgetSettings)
      .values(buildWidgetSettings(orgA.id, { launcherLabel: 'x'.repeat(30), position: 'left' }))
      .returning();

    expect(row).toMatchObject({ launcherLabel: 'x'.repeat(30), position: 'left' });
  });

  it('RF-WID-09 the database rejects a repeated public key', async () => {
    const { db, orgA, orgB } = await openDb();
    await db
      .insert(widgetSettings)
      .values(buildWidgetSettings(orgA.id, { publicKey: 'pk_live_a' }));

    await expect(
      db.insert(widgetSettings).values(buildWidgetSettings(orgB.id, { publicKey: 'pk_live_a' })),
    ).rejects.toThrow();
  });

  it('RF-WID-04 the database rejects a repeated visitor token hash', async () => {
    const { db, orgA, orgB } = await openDb();
    await db.insert(visitors).values(buildVisitor(orgA.id, { tokenHash: 'same' }));

    await expect(
      db.insert(visitors).values(buildVisitor(orgB.id, { tokenHash: 'same' })),
    ).rejects.toThrow();
  });

  it('RF-WID-04 the visitor locale CHECK rejects an unknown locale', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(visitors).values({ ...buildVisitor(orgA.id), locale: 'fr' } as never),
    ).rejects.toThrow();
  });

  it('RN-27 the database rejects a visitor email without consent_at', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(visitors).values(buildVisitor(orgA.id, { email: 'ana@example.com' })),
    ).rejects.toThrow();
  });

  it('RN-27 the database accepts a visitor email with consent_at and a visitor with neither', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db
        .insert(visitors)
        .values([
          buildVisitor(orgA.id, { email: 'ana@example.com', consentAt: new Date() }),
          buildVisitor(orgA.id),
        ]),
    ).resolves.toBeDefined();
  });

  it('RN-27 the database rejects clearing consent_at while an email is stored', async () => {
    const { db, orgA } = await openDb();
    const visitor = buildVisitor(orgA.id, { email: 'ana@example.com', consentAt: new Date() });
    await db.insert(visitors).values(visitor);

    await expect(
      db.update(visitors).set({ consentAt: null }).where(eq(visitors.id, visitor.id)),
    ).rejects.toThrow();
  });

  it.each(['ai', 'waiting', 'assigned'] as const)(
    'RN-16 the database allows only one open conversation per visitor (%s)',
    async (status) => {
      const { db, orgA } = await openDb();
      const visitor = buildVisitor(orgA.id);
      await db.insert(visitors).values(visitor);
      await db.insert(conversations).values(buildConversation(orgA.id, visitor.id, { status }));

      await expect(
        db.insert(conversations).values(buildConversation(orgA.id, visitor.id)),
      ).rejects.toThrow();
    },
  );

  it('RN-16 the database allows a new conversation once the open one is closed', async () => {
    const { db, orgA } = await openDb();
    const visitor = buildVisitor(orgA.id);
    await db.insert(visitors).values(visitor);
    const first = buildConversation(orgA.id, visitor.id);
    await db.insert(conversations).values(first);
    await db
      .update(conversations)
      .set({ status: 'closed', closedBy: 'visitor', closedAt: new Date() })
      .where(eq(conversations.id, first.id));

    await expect(
      db.insert(conversations).values(buildConversation(orgA.id, visitor.id)),
    ).resolves.toBeDefined();
    await expect(
      db
        .insert(conversations)
        .values(buildConversation(orgA.id, visitor.id, { status: 'closed', closedBy: 'system' })),
    ).resolves.toBeDefined();
  });

  it('RN-16 different visitors can each have an open conversation', async () => {
    const { db, orgA } = await openDb();

    await expect(seedConversation(db, orgA.id)).resolves.toBeDefined();
    await expect(seedConversation(db, orgA.id)).resolves.toBeDefined();
  });

  it.each([
    ['status', { status: 'reopened' }],
    ['handoff reason', { handoffReason: 'because' }],
    ['closed by', { closedBy: 'bot' }],
    ['locale', { locale: 'fr' }],
    ['page url length', { pageUrl: `https://example.com/${'x'.repeat(2000)}` }],
  ])('RF-WID-05 the conversation %s CHECK rejects an invalid value', async (_name, overrides) => {
    const { db, orgA } = await openDb();
    const visitor = buildVisitor(orgA.id);
    await db.insert(visitors).values(visitor);

    await expect(
      db
        .insert(conversations)
        .values({ ...buildConversation(orgA.id, visitor.id), ...overrides } as never),
    ).rejects.toThrow();
  });

  it('RF-WID-05 a conversation accepts every handoff reason, closer and a page url of 2,000 characters', async () => {
    const { db, orgA } = await openDb();
    const rows = [];
    for (const [index, handoffReason] of HANDOFF_REASONS.entries()) {
      const visitor = buildVisitor(orgA.id);
      await db.insert(visitors).values(visitor);
      rows.push(
        buildConversation(orgA.id, visitor.id, {
          status: 'closed',
          handoffReason,
          closedBy: CONVERSATION_CLOSERS[index % CONVERSATION_CLOSERS.length],
          pageUrl: 'x'.repeat(2000),
        }),
      );
    }

    await expect(db.insert(conversations).values(rows)).resolves.toBeDefined();
  });

  it.each([
    ['author type', { authorType: 'bot' }],
    ['status', { status: 'draft' }],
    ['feedback', { feedback: 'meh' }],
    ['outcome', { outcome: 'maybe' }],
  ])('RF-WID-05 the message %s CHECK rejects an invalid value', async (_name, overrides) => {
    const { db, orgA } = await openDb();
    const { conversation } = await seedConversation(db, orgA.id);

    await expect(
      db
        .insert(messages)
        .values({ ...buildMessage(orgA.id, conversation.id), ...overrides } as never),
    ).rejects.toThrow();
  });

  it('RF-AI-10 a message accepts every author type, status, feedback and Phase 3 outcome', async () => {
    const { db, orgA } = await openDb();
    const { conversation } = await seedConversation(db, orgA.id);
    const rows = [
      ...MESSAGE_AUTHOR_TYPES.map((authorType) =>
        buildMessage(orgA.id, conversation.id, { authorType }),
      ),
      ...ANSWER_OUTCOMES.map((outcome) =>
        buildMessage(orgA.id, conversation.id, {
          authorType: 'ai',
          outcome,
          status: 'streaming',
          feedback: 'helpful',
        }),
      ),
      buildMessage(orgA.id, conversation.id, { feedback: 'not_helpful' }),
    ];

    await expect(db.insert(messages).values(rows)).resolves.toBeDefined();
  });

  it('RF-WID-05 a message defaults to final, not an internal note, without feedback or outcome', async () => {
    const { db, orgA } = await openDb();
    const { conversation } = await seedConversation(db, orgA.id);

    const [row] = await db
      .insert(messages)
      .values(buildMessage(orgA.id, conversation.id))
      .returning();

    expect(row).toMatchObject({
      status: 'final',
      isInternalNote: false,
      feedback: null,
      outcome: null,
      clientId: null,
    });
  });

  it('RF-WID-05 the database rejects a repeated client id inside one conversation', async () => {
    const { db, orgA } = await openDb();
    const { conversation } = await seedConversation(db, orgA.id);
    await db.insert(messages).values(buildMessage(orgA.id, conversation.id, { clientId: 'c-1' }));

    await expect(
      db.insert(messages).values(buildMessage(orgA.id, conversation.id, { clientId: 'c-1' })),
    ).rejects.toThrow();
  });

  it('RF-WID-05 the same client id is accepted in another conversation and repeated null client ids are accepted', async () => {
    const { db, orgA } = await openDb();
    const first = await seedConversation(db, orgA.id);
    const second = await seedConversation(db, orgA.id);
    await db
      .insert(messages)
      .values(buildMessage(orgA.id, first.conversation.id, { clientId: 'c-1' }));

    await expect(
      db
        .insert(messages)
        .values([
          buildMessage(orgA.id, second.conversation.id, { clientId: 'c-1' }),
          buildMessage(orgA.id, first.conversation.id),
          buildMessage(orgA.id, first.conversation.id),
        ]),
    ).resolves.toBeDefined();
  });

  it('RF-DOC-13 deleting a chunk keeps the citation with chunk_id null', async () => {
    const { db, orgA } = await openDb();
    const { message } = await seedConversation(db, orgA.id);
    const document = buildDocument(orgA.id);
    await db.insert(documents).values(document);
    const chunk = buildChunk(orgA.id, document.id);
    await db.insert(chunks).values(chunk);
    const citation = buildCitation(orgA.id, message.id, {
      chunkId: chunk.id,
      documentId: document.id,
    });
    await db.insert(citations).values(citation);

    await db.delete(chunks).where(eq(chunks.id, chunk.id));

    const [row] = await db.select().from(citations).where(eq(citations.id, citation.id));
    expect(row).toMatchObject({
      chunkId: null,
      documentId: document.id,
      documentTitle: 'Delivery policy',
    });
  });

  it('RF-DOC-13 deleting a document keeps the citation with its title snapshot', async () => {
    const { db, orgA } = await openDb();
    const { message } = await seedConversation(db, orgA.id);
    const document = buildDocument(orgA.id);
    await db.insert(documents).values(document);
    const citation = buildCitation(orgA.id, message.id, { documentId: document.id });
    await db.insert(citations).values(citation);

    await db.delete(documents).where(eq(documents.id, document.id));

    const [row] = await db.select().from(citations).where(eq(citations.id, citation.id));
    expect(row).toMatchObject({ documentId: null, documentTitle: 'Delivery policy', score: 0.82 });
  });

  it('RF-WID-07 deleting a conversation removes its messages, citations and unanswered questions', async () => {
    const { db, orgA } = await openDb();
    const { conversation, message } = await seedConversation(db, orgA.id);
    await db.insert(citations).values(buildCitation(orgA.id, message.id));
    await db.insert(unansweredQuestions).values(buildUnansweredQuestion(orgA.id, message.id));

    await db.delete(conversations).where(eq(conversations.id, conversation.id));

    expect(await db.select().from(messages)).toEqual([]);
    expect(await db.select().from(citations)).toEqual([]);
    expect(await db.select().from(unansweredQuestions)).toEqual([]);
  });

  it('RF-WID-07 deleting a membership keeps the conversation and the message it authored', async () => {
    const { db, orgA } = await openDb();
    const user = buildUser();
    await db.insert(users).values(user);
    const membership = buildMembership(orgA.id, user.id, 'agent');
    await db.insert(memberships).values(membership);
    const { conversation, message } = await seedConversation(db, orgA.id);
    await db
      .update(conversations)
      .set({ status: 'waiting', assignedTo: membership.id })
      .where(eq(conversations.id, conversation.id));
    await db
      .update(messages)
      .set({ authorType: 'agent', authorMembershipId: membership.id })
      .where(eq(messages.id, message.id));

    await db.delete(memberships).where(eq(memberships.id, membership.id));

    const [conversationRow] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversation.id));
    const [messageRow] = await db.select().from(messages).where(eq(messages.id, message.id));
    expect(conversationRow?.assignedTo).toBeNull();
    expect(messageRow?.authorMembershipId).toBeNull();
  });

  it('RN-01 scoped selects on the widget tables never return another organization rows', async () => {
    const { db, orgA, orgB } = await openDb();
    await db
      .insert(widgetSettings)
      .values([buildWidgetSettings(orgA.id), buildWidgetSettings(orgB.id)]);
    const inA = await seedConversation(db, orgA.id);
    const inB = await seedConversation(db, orgB.id);
    await db
      .insert(citations)
      .values([buildCitation(orgA.id, inA.message.id), buildCitation(orgB.id, inB.message.id)]);
    await db
      .insert(unansweredQuestions)
      .values([
        buildUnansweredQuestion(orgA.id, inA.message.id),
        buildUnansweredQuestion(orgB.id, inB.message.id),
      ]);

    const scopedA = scoped(db, orgA.id);
    const organizationIds = [
      (await scopedA.select(widgetSettings)).map((row) => row.organizationId),
      (await scopedA.select(visitors)).map((row) => row.organizationId),
      (await scopedA.select(conversations)).map((row) => row.organizationId),
      (await scopedA.select(messages)).map((row) => row.organizationId),
      (await scopedA.select(citations)).map((row) => row.organizationId),
      (await scopedA.select(unansweredQuestions)).map((row) => row.organizationId),
    ];

    expect(organizationIds).toEqual(Array.from({ length: 6 }, () => [orgA.id]));
  });

  it('RF-ORG-10 organization purge cascades every widget table', async () => {
    const { db, orgA } = await openDb();
    await db.insert(widgetSettings).values(buildWidgetSettings(orgA.id));
    const { message } = await seedConversation(db, orgA.id);
    await db.insert(citations).values(buildCitation(orgA.id, message.id));
    await db.insert(unansweredQuestions).values(buildUnansweredQuestion(orgA.id, message.id));

    await db.delete(organizations).where(eq(organizations.id, orgA.id));

    expect(await db.select().from(widgetSettings)).toEqual([]);
    expect(await db.select().from(visitors)).toEqual([]);
    expect(await db.select().from(conversations)).toEqual([]);
    expect(await db.select().from(messages)).toEqual([]);
    expect(await db.select().from(citations)).toEqual([]);
    expect(await db.select().from(unansweredQuestions)).toEqual([]);
  });

  it.each(['widget.updated', 'widget.key_rotated'] as const)(
    'SEG-09 the audit CHECK accepts %s',
    async (type) => {
      const { db, orgA } = await openDb();

      await expect(
        db.insert(auditEvents).values(buildAuditEvent(orgA.id, { type })),
      ).resolves.toBeDefined();
    },
  );

  it('SEG-09 the audit CHECK still rejects an unknown type', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(auditEvents).values(buildAuditEvent(orgA.id, { type: 'widget.deleted' as never })),
    ).rejects.toThrow();
  });
});
