import { cosineDistance, eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { chunks, jobs } from '../src/database/schema/index.js';
import type { JobHandler } from '../src/jobs/index.js';
import { documentKey } from '../src/storage/index.js';
import {
  acceptedDocumentId,
  importFaqCsv,
  importUrl,
  uploadDocument,
  type RequestActor,
} from '../test/helpers/document-requests.js';
import { findDocumentRow } from '../test/helpers/ingestion-harness.js';
import { only } from '../test/helpers/rows.js';
import {
  articleHtml,
  htmlReply,
  PUBLIC_IP,
  resolverFor,
  scripted,
  stubFetchPage,
} from '../test/helpers/stub-transport.js';
import {
  faqCsvFixture,
  readableDocxFixture,
  readablePdfFixture,
} from '../test/helpers/upload-files.js';
import { pause } from '../test/helpers/waiting.js';
import {
  chunksOf,
  KNOWLEDGE_BASE_TIMEOUT_MS,
  registerOwner,
  useKnowledgeBase,
  type KnowledgeBase,
} from './helpers/knowledge-base-harness.js';
import { buildWorker, drain } from './helpers/worker-harness.js';

const PAGE_URL = 'https://docs.example.com/help/shipping';
const PAGE_PARAGRAPH =
  'Delivery takes three business days across the whole country for every order.';

const open = useKnowledgeBase();

const refundText = (marker: string) =>
  `Refund policy ${marker}: refunds are issued within fourteen days of the request.`;

const contentOf = async (knowledgeBase: KnowledgeBase, documentId: string): Promise<string> =>
  (await chunksOf(knowledgeBase.db, documentId)).map((row) => row.content).join('\n');

const uploadRefundPdf = async (knowledgeBase: KnowledgeBase, owner: RequestActor) =>
  acceptedDocumentId(
    await uploadDocument(knowledgeBase.app, owner, readablePdfFixture(refundText(uuidv7()))),
  );

describe('knowledge base ingestion', { timeout: KNOWLEDGE_BASE_TIMEOUT_MS }, () => {
  it('RF-DOC-06 test-pg: PDF, DOCX, CSV and URL documents become ready through the real worker', async () => {
    const resolver = resolverFor({ 'docs.example.com': [PUBLIC_IP] });
    const { transport, requests } = scripted([htmlReply(articleHtml(PAGE_PARAGRAPH))]);
    const knowledgeBase = await open({
      fetchPage: stubFetchPage(transport, resolver),
      urlResolver: resolver,
    });
    const { app, db, storage } = knowledgeBase;
    const owner = await registerOwner(app);
    const pdfMarker = uuidv7();
    const docxMarker = uuidv7();
    const csv = faqCsvFixture('faq.csv', 3);

    const pdfId = acceptedDocumentId(
      await uploadDocument(app, owner, readablePdfFixture(refundText(pdfMarker))),
    );
    const docxId = acceptedDocumentId(
      await uploadDocument(app, owner, readableDocxFixture(refundText(docxMarker))),
    );
    const csvId = acceptedDocumentId(await importFaqCsv(app, owner, csv));
    const urlId = acceptedDocumentId(await importUrl(app, owner, PAGE_URL));
    await knowledgeBase.drainJobs();

    const documentIds = [pdfId, docxId, csvId, urlId];
    for (const documentId of documentIds) {
      expect(await findDocumentRow(db, documentId)).toMatchObject({
        status: 'ready',
        errorCode: null,
        version: 1,
      });
    }
    expect(await contentOf(knowledgeBase, pdfId)).toContain(pdfMarker);
    expect(await contentOf(knowledgeBase, docxId)).toContain(docxMarker);
    expect(await contentOf(knowledgeBase, urlId)).toContain(PAGE_PARAGRAPH);
    expect(await chunksOf(db, csvId)).toHaveLength(3);
    expect(await contentOf(knowledgeBase, csvId)).toContain('What is item 0');
    for (const documentId of documentIds) {
      const row = await findDocumentRow(db, documentId);
      expect(row.chunkCount).toBe((await chunksOf(db, documentId)).length);
      expect(row.chunkCount).toBeGreaterThan(0);
    }
    expect(requests.map((entry) => entry.href)).toEqual([PAGE_URL]);
    expect(storage.keys().sort()).toEqual(
      documentIds.map((documentId) => documentKey(owner.organizationId, documentId)).sort(),
    );
    const queued = await db.select().from(jobs).where(eq(jobs.type, 'document.ingest'));
    expect(queued).toHaveLength(4);
    expect(queued.every((job) => job.status === 'done' && job.attempts === 0)).toBe(true);
  });

  it('RNF-10 test-pg: two workers process two documents without double processing', async () => {
    const knowledgeBase = await open();
    const { app, db } = knowledgeBase;
    const owner = await registerOwner(app);
    const documentIds = [
      await uploadRefundPdf(knowledgeBase, owner),
      await uploadRefundPdf(knowledgeBase, owner),
    ];
    const handledBy = new Map<string, string[]>();
    const slowIngestion =
      (workerId: string): JobHandler =>
      async (job) => {
        const { documentId } = job.payload as { documentId: string };
        handledBy.set(documentId, [...(handledBy.get(documentId) ?? []), workerId]);
        await pause(300);
        await knowledgeBase.ingest(job);
      };
    const workerFor = (workerId: string) => {
      const registry = knowledgeBase.registryWith(slowIngestion(workerId));
      return buildWorker(knowledgeBase.connect(), registry, { id: workerId });
    };
    const workers = [workerFor('worker-a'), workerFor('worker-b')];

    await Promise.all(workers.map((worker) => drain(worker)));

    expect([...handledBy.keys()].sort()).toEqual([...documentIds].sort());
    expect([...handledBy.values()].every((handlers) => handlers.length === 1)).toBe(true);
    expect([...handledBy.values()].flat().sort()).toEqual(['worker-a', 'worker-b']);
    for (const documentId of documentIds) {
      const row = await findDocumentRow(db, documentId);
      const positions = (await chunksOf(db, documentId)).map((chunk) => chunk.position);
      expect(row).toMatchObject({ status: 'ready', version: 1 });
      expect(positions).toEqual(Array.from({ length: row.chunkCount }, (_, index) => index));
    }
    const finished = await db.select().from(jobs).where(eq(jobs.type, 'document.ingest'));
    expect(finished.every((job) => job.status === 'done' && job.attempts === 0)).toBe(true);
  });

  it('RF-DOC-06 test-pg: chunks go into the HNSW index and a cosine-ordered query returns the expected chunk first', async () => {
    const knowledgeBase = await open();
    const { app, db, llm } = knowledgeBase;
    const owner = await registerOwner(app);
    const firstId = await uploadRefundPdf(knowledgeBase, owner);
    const expectedDocumentId = await uploadRefundPdf(knowledgeBase, owner);
    const lastId = await uploadRefundPdf(knowledgeBase, owner);
    const documentIds = [firstId, expectedDocumentId, lastId];
    await knowledgeBase.drainJobs();
    const expectedChunk = only(await chunksOf(db, expectedDocumentId));
    const queryVector = only(await llm.embed([expectedChunk.content]));
    const vectorLiteral = sql.raw(`'${JSON.stringify(queryVector)}'::vector`);

    const indexes = await db.execute(
      sql`SELECT indexdef FROM pg_indexes WHERE tablename = 'chunks' AND indexname = 'chunks_embedding_hnsw_idx' AND schemaname = current_schema()`,
    );
    const { plan, ranked } = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      const explained = await tx.execute(
        sql`EXPLAIN SELECT id FROM chunks ORDER BY embedding <=> ${vectorLiteral} LIMIT 3`,
      );
      const rows = await tx
        .select({
          id: chunks.id,
          documentId: chunks.documentId,
          distance: cosineDistance(chunks.embedding, queryVector),
        })
        .from(chunks)
        .where(eq(chunks.organizationId, owner.organizationId))
        .orderBy(cosineDistance(chunks.embedding, queryVector))
        .limit(3);
      return {
        plan: explained.rows.map((row) => String(row['QUERY PLAN'])).join('\n'),
        ranked: rows,
      };
    });

    const definitions = indexes.rows.map((row) => String(row['indexdef']));
    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toMatch(/USING hnsw .*vector_cosine_ops/);
    expect(plan).toContain('chunks_embedding_hnsw_idx');
    expect(ranked).toHaveLength(3);
    expect(ranked[0]).toMatchObject({ id: expectedChunk.id, documentId: expectedDocumentId });
    expect(Number(ranked[0]?.distance)).toBeCloseTo(0, 5);
    expect(ranked.map((row) => row.documentId).sort()).toEqual([...documentIds].sort());
  });
});
