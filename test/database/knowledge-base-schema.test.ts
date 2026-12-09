import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { bumpKbVersion, getKbVersion } from '../../src/database/kb-version.js';
import { scoped } from '../../src/database/scoped.js';
import {
  auditEvents,
  chunks,
  documents,
  faqEntries,
  kbVersions,
  organizations,
} from '../../src/database/schema/index.js';
import { buildAuditEvent } from '../helpers/audit-rows.js';
import { buildOrganization } from '../helpers/identity-rows.js';
import {
  buildChunk,
  buildDocument,
  buildEmbedding,
  buildFaqEntry,
} from '../helpers/knowledge-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  await testDb.db.insert(organizations).values([orgA, orgB]);
  return { db: testDb.db, orgA, orgB };
};

describe('knowledge base schema on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RF-DOC-05 the database rejects a second document with the same content hash in one organization', async () => {
    const { db, orgA, orgB } = await openDb();
    await db.insert(documents).values(buildDocument(orgA.id, { contentHash: 'same' }));

    await expect(
      db.insert(documents).values(buildDocument(orgA.id, { contentHash: 'same' })),
    ).rejects.toThrow();
    await expect(
      db.insert(documents).values(buildDocument(orgB.id, { contentHash: 'same' })),
    ).resolves.toBeDefined();
  });

  it('RF-DOC-04 a second faq document in one organization is rejected', async () => {
    const { db, orgA, orgB } = await openDb();
    const faq = { sourceType: 'faq', contentHash: null } as const;
    await db.insert(documents).values(buildDocument(orgA.id, faq));

    await expect(db.insert(documents).values(buildDocument(orgA.id, faq))).rejects.toThrow();
    await expect(db.insert(documents).values(buildDocument(orgB.id, faq))).resolves.toBeDefined();
  });

  it.each([
    ['status', { status: 'unknown' }],
    ['source type', { sourceType: 'zip' }],
    ['error code', { errorCode: 'UNKNOWN' }],
    ['progress', { progress: 101 }],
    ['title length', { title: 'x'.repeat(201) }],
  ])('SEG-13 the %s CHECK rejects an invalid value', async (_name, overrides) => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(documents).values({ ...buildDocument(orgA.id), ...overrides } as never),
    ).rejects.toThrow();
  });

  it('RF-DOC-01 a new document starts queued at version 0 and revision 0', async () => {
    const { db, orgA } = await openDb();

    const [row] = await db.insert(documents).values(buildDocument(orgA.id)).returning();

    expect(row).toMatchObject({
      status: 'queued',
      progress: 0,
      chunkCount: 0,
      isActive: true,
      version: 0,
      revision: 0,
      errorCode: null,
    });
  });

  it('RF-DOC-06 an embedding with 767 dimensions is rejected', async () => {
    const { db, orgA } = await openDb();
    const document = buildDocument(orgA.id);
    await db.insert(documents).values(document);

    await expect(
      db
        .insert(chunks)
        .values(buildChunk(orgA.id, document.id, { embedding: buildEmbedding(767) })),
    ).rejects.toThrow();
  });

  it('RF-DOC-06 search_tsv is filled from the content', async () => {
    const { db, orgA } = await openDb();
    const document = buildDocument(orgA.id);
    await db.insert(documents).values(document);

    const [row] = await db
      .insert(chunks)
      .values(buildChunk(orgA.id, document.id, { content: 'Delivery takes three days' }))
      .returning();

    expect(row?.searchTsv).toContain("'delivery':1");
    expect(row?.searchTsv).toContain("'three':3");
  });

  it('RN-01 scoped selects on documents and chunks never return another organization rows', async () => {
    const { db, orgA, orgB } = await openDb();
    const [docA, docB] = [buildDocument(orgA.id), buildDocument(orgB.id)];
    await db.insert(documents).values([docA, docB]);
    await db.insert(chunks).values([buildChunk(orgA.id, docA.id), buildChunk(orgB.id, docB.id)]);

    const documentsInA = await scoped(db, orgA.id).select(documents);
    const chunksInA = await scoped(db, orgA.id).select(chunks);

    expect(documentsInA.map((row) => row.id)).toEqual([docA.id]);
    expect(chunksInA.map((row) => row.documentId)).toEqual([docA.id]);
  });

  it('RN-20 deleting a document row cascades to its chunks and FAQ entries', async () => {
    const { db, orgA } = await openDb();
    const document = buildDocument(orgA.id, { sourceType: 'faq', contentHash: null });
    await db.insert(documents).values(document);
    await db.insert(chunks).values(buildChunk(orgA.id, document.id));
    await db.insert(faqEntries).values(buildFaqEntry(orgA.id, document.id));

    await db.delete(documents).where(eq(documents.id, document.id));

    expect(await db.select().from(chunks)).toEqual([]);
    expect(await db.select().from(faqEntries)).toEqual([]);
  });

  it('RF-DOC-04 FAQ entry length CHECKs reject an empty question and an over-long answer', async () => {
    const { db, orgA } = await openDb();
    const document = buildDocument(orgA.id, { sourceType: 'faq', contentHash: null });
    await db.insert(documents).values(document);

    await expect(
      db.insert(faqEntries).values(buildFaqEntry(orgA.id, document.id, { question: '' })),
    ).rejects.toThrow();
    await expect(
      db
        .insert(faqEntries)
        .values(buildFaqEntry(orgA.id, document.id, { answer: 'a'.repeat(3001) })),
    ).rejects.toThrow();
  });

  it('RF-ORG-10 organization purge cascades documents, chunks, FAQ entries and kb_versions', async () => {
    const { db, orgA } = await openDb();
    const document = buildDocument(orgA.id, { sourceType: 'faq', contentHash: null });
    await db.insert(documents).values(document);
    await db.insert(chunks).values(buildChunk(orgA.id, document.id));
    await db.insert(faqEntries).values(buildFaqEntry(orgA.id, document.id));
    await bumpKbVersion(db, orgA.id);

    await db.delete(organizations).where(eq(organizations.id, orgA.id));

    expect(await db.select().from(documents)).toEqual([]);
    expect(await db.select().from(chunks)).toEqual([]);
    expect(await db.select().from(faqEntries)).toEqual([]);
    expect(await db.select().from(kbVersions)).toEqual([]);
  });

  it.each(['document.created', 'document.replaced', 'document.deleted'] as const)(
    'SEG-09 the audit CHECK accepts %s',
    async (type) => {
      const { db, orgA } = await openDb();

      await expect(
        db.insert(auditEvents).values(buildAuditEvent(orgA.id, { type })),
      ).resolves.toBeDefined();
    },
  );

  it('RN-08 bumpKbVersion creates the row at 1 and increments it', async () => {
    const { db, orgA, orgB } = await openDb();

    const first = await bumpKbVersion(db, orgA.id);
    const second = await bumpKbVersion(db, orgA.id);
    const other = await bumpKbVersion(db, orgB.id);

    expect([first, second, other]).toEqual([1, 2, 1]);
  });

  it('RF-AI-11 getKbVersion is 0 before any change and follows every bump of its own organization', async () => {
    const { db, orgA, orgB } = await openDb();

    expect(await getKbVersion(db, orgA.id)).toBe(0);
    await bumpKbVersion(db, orgA.id);
    await bumpKbVersion(db, orgA.id);
    await bumpKbVersion(db, orgB.id);

    expect(await getKbVersion(db, orgA.id)).toBe(2);
    expect(await getKbVersion(db, orgB.id)).toBe(1);
  });
});
