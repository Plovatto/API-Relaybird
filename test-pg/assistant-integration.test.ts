import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { ASSISTANT_DEFAULTS } from '../src/config/assistant.js';
import { createLogger } from '../src/config/logger.js';
import { chunks, documents, organizations, usageCounters } from '../src/database/schema/index.js';
import { FakeLlmProvider } from '../src/llm/fake-provider.js';
import type { LlmProvider } from '../src/llm/types.js';
import { createAnswerEngine } from '../src/modules/assistant/answer-engine.js';
import { getUsage } from '../src/modules/assistant/quota.js';
import { buildUsageCounter } from '../test/helpers/assistant-rows.js';
import { webOrigin } from '../test/helpers/build-app.js';
import {
  acceptedDocumentId,
  documentsPath,
  removeDocument,
  uploadDocument,
} from '../test/helpers/document-requests.js';
import { buildOrganization } from '../test/helpers/identity-rows.js';
import { buildAngledEmbedding, buildChunk, buildDocument } from '../test/helpers/knowledge-rows.js';
import { readablePdfFixture } from '../test/helpers/upload-files.js';
import {
  KNOWLEDGE_BASE_TIMEOUT_MS,
  registerOwner,
  useKnowledgeBase,
  type KnowledgeBase,
} from './helpers/knowledge-base-harness.js';

const NOW = new Date('2026-05-10T12:00:00Z');
const DELIVERY_TEXT =
  'Delivery takes three business days across the whole country. Orders ship from our warehouse.';
const REFUND_TEXT =
  'Refunds are issued within fourteen days after the returned parcel reaches our warehouse.';
const OFF_TOPIC_QUESTION = 'What is the airspeed of an unladen swallow?';
const FALLBACK_EN = ASSISTANT_DEFAULTS.fallback.en;
const HNSW_SEED_CHUNKS = 3000;
const INSERT_BATCH = 500;

const open = useKnowledgeBase();

type Owner = Awaited<ReturnType<typeof registerOwner>>;

interface PlaygroundBody {
  outcome: string;
  answer: string;
  chunks: { documentId: string; passedThreshold: boolean }[];
  quota: { used: number; limit: number };
}

const ingest = async (knowledgeBase: KnowledgeBase, owner: Owner, text: string) => {
  const id = acceptedDocumentId(
    await uploadDocument(knowledgeBase.app, owner, readablePdfFixture(text)),
  );
  await knowledgeBase.drainJobs();
  const [row] = await knowledgeBase.db
    .select({ status: documents.status })
    .from(documents)
    .where(eq(documents.id, id));
  expect(row?.status).toBe('ready');
  return id;
};

const setActive = (
  knowledgeBase: KnowledgeBase,
  owner: Owner,
  documentId: string,
  active: boolean,
) =>
  request(knowledgeBase.app)
    .patch(documentsPath(owner, `/${documentId}`))
    .set('Origin', webOrigin)
    .set('Cookie', owner.cookie)
    .send({ isActive: active });

const askPlayground = async (knowledgeBase: KnowledgeBase, owner: Owner, question: string) => {
  const response = await request(knowledgeBase.app)
    .post(`/api/orgs/${owner.organizationId}/assistant/playground`)
    .set('Origin', webOrigin)
    .set('Cookie', owner.cookie)
    .send({ question, locale: 'en' });
  expect(response.status).toBe(200);
  return response.body as PlaygroundBody;
};

const engineOn = (db: KnowledgeBase['db'], llm: LlmProvider, organizationId: string) => {
  const engine = createAnswerEngine({
    db,
    llm,
    clock: () => NOW,
    logger: createLogger({ level: 'silent' }),
    limits: { platformDailyLlmLimit: 1000 },
  });
  return (question: string, useCache = false) =>
    engine.answer({ organizationId, question, history: [], locale: 'en', useCache });
};

describe('assistant integration on Postgres', { timeout: KNOWLEDGE_BASE_TIMEOUT_MS }, () => {
  it('RN-08 test-pg: an inactive document never reaches the playground', async () => {
    const knowledgeBase = await open();
    const owner = await registerOwner(knowledgeBase.app);
    const documentId = await ingest(knowledgeBase, owner, DELIVERY_TEXT);

    const active = await askPlayground(knowledgeBase, owner, DELIVERY_TEXT);
    expect(active.outcome).toBe('answered');
    expect(active.chunks.map((chunk) => chunk.documentId)).toContain(documentId);

    expect((await setActive(knowledgeBase, owner, documentId, false)).status).toBe(200);
    const inactive = await askPlayground(knowledgeBase, owner, DELIVERY_TEXT);

    expect(inactive.outcome).toBe('no_match');
    expect(inactive.answer).toBe(FALLBACK_EN);
    expect(inactive.chunks).toEqual([]);
    expect(inactive.quota.used).toBe(1);
  });

  it('RN-09 test-pg: an unrelated question returns the fallback without a model call', async () => {
    const knowledgeBase = await open();
    const owner = await registerOwner(knowledgeBase.app);
    await ingest(knowledgeBase, owner, DELIVERY_TEXT);
    const llm = new FakeLlmProvider();
    const stream = vi.spyOn(llm, 'stream');
    const complete = vi.spyOn(llm, 'complete');
    const ask = engineOn(knowledgeBase.db, llm, owner.organizationId);

    const result = await ask(OFF_TOPIC_QUESTION);

    expect(result.outcome).toBe('no_match');
    expect(result.answer).toBe(FALLBACK_EN);
    expect(stream).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(await getUsage(knowledgeBase.db, owner.organizationId, NOW)).toMatchObject({ used: 0 });
  });

  it('RN-10 test-pg: an answer with an invalid citation becomes the fallback', async () => {
    const knowledgeBase = await open();
    const owner = await registerOwner(knowledgeBase.app);
    await ingest(knowledgeBase, owner, DELIVERY_TEXT);
    const ask = engineOn(
      knowledgeBase.db,
      new FakeLlmProvider(['Delivery takes three business days [7]']),
      owner.organizationId,
    );

    const result = await ask(DELIVERY_TEXT);

    expect(result.outcome).toBe('fallback');
    expect(result.answer).toBe(FALLBACK_EN);
    expect(result.citations).toEqual([]);
    expect(await getUsage(knowledgeBase.db, owner.organizationId, NOW)).toMatchObject({ used: 0 });
  });

  it('RF-AI-11 test-pg: deleting a document invalidates the cached answer', async () => {
    const knowledgeBase = await open();
    const owner = await registerOwner(knowledgeBase.app);
    const documentId = await ingest(knowledgeBase, owner, DELIVERY_TEXT);
    const ask = engineOn(knowledgeBase.db, new FakeLlmProvider(), owner.organizationId);

    const first = await ask(DELIVERY_TEXT, true);
    const second = await ask(DELIVERY_TEXT, true);
    expect(first.outcome).toBe('answered');
    expect(second.outcome).toBe('cached');

    expect((await removeDocument(knowledgeBase.app, owner, documentId)).status).toBe(204);
    const afterDelete = await ask(DELIVERY_TEXT, true);

    expect(afterDelete.outcome).toBe('no_match');
    expect(afterDelete.answer).toBe(FALLBACK_EN);
  });

  it('RN-12 test-pg: quota counts only generated answers across parallel requests', async () => {
    const knowledgeBase = await open();
    const owner = await registerOwner(knowledgeBase.app);
    await ingest(knowledgeBase, owner, DELIVERY_TEXT);
    await knowledgeBase.db
      .insert(usageCounters)
      .values(buildUsageCounter(owner.organizationId, { period: '2026-05', aiMessages: 95 }));
    const answerable = Array.from({ length: 12 }, () => DELIVERY_TEXT);
    const unrelated = Array.from({ length: 4 }, () => OFF_TOPIC_QUESTION);

    const askConcurrently = (questions: string[]) =>
      Promise.all(
        questions.map((question) =>
          engineOn(knowledgeBase.connect(), new FakeLlmProvider(), owner.organizationId)(question),
        ),
      );
    const unrelatedResults = await askConcurrently(unrelated);
    const answerableResults = await askConcurrently(answerable);
    const results = [...answerableResults, ...unrelatedResults];

    const count = (outcome: string) =>
      results.filter((result) => result.outcome === outcome).length;
    expect(count('answered')).toBe(5);
    expect(count('quota_exceeded')).toBe(7);
    expect(count('no_match')).toBe(4);
    expect(await getUsage(knowledgeBase.db, owner.organizationId, NOW)).toEqual({
      used: 100,
      limit: 100,
    });
  });

  it('RNF-03 test-pg: retrieval uses the HNSW index', async () => {
    const knowledgeBase = await open();
    const { db } = knowledgeBase;
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);
    const document = buildDocument(organization.id, { version: 1 });
    await db.insert(documents).values(document);
    const rows = Array.from({ length: HNSW_SEED_CHUNKS }, (_, position) =>
      buildChunk(organization.id, document.id, {
        position,
        content: `chunk ${String(position)}`,
        embedding: buildAngledEmbedding((position / HNSW_SEED_CHUNKS) * Math.PI),
      }),
    );
    for (let start = 0; start < rows.length; start += INSERT_BATCH) {
      await db.insert(chunks).values(rows.slice(start, start + INSERT_BATCH));
    }
    await db.execute(sql`ANALYZE chunks`);
    const literal = sql.raw(`'${JSON.stringify(buildAngledEmbedding(0))}'::vector`);

    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      await tx.execute(sql`SET LOCAL enable_sort = off`);
      await tx.execute(sql`SET LOCAL enable_mergejoin = off`);
      await tx.execute(sql`SET LOCAL enable_hashjoin = off`);
      const explained = await tx.execute(
        sql`EXPLAIN SELECT chunks.id FROM chunks
          INNER JOIN documents ON documents.id = chunks.document_id
            AND documents.organization_id = chunks.organization_id
          WHERE chunks.organization_id = ${organization.id}
            AND chunks.document_version = documents.version
            AND documents.is_active = true
          ORDER BY chunks.embedding <=> ${literal}, chunks.id
          LIMIT 6`,
      );
      return explained.rows.map((row) => String(row['QUERY PLAN'])).join('\n');
    });

    expect(plan).toContain('chunks_embedding_hnsw_idx');
  });

  it("RN-01 test-pg: two organizations with the same text never see each other's chunks", async () => {
    const knowledgeBase = await open();
    const first = await registerOwner(knowledgeBase.app);
    const second = await registerOwner(knowledgeBase.app);
    const firstDocument = await ingest(knowledgeBase, first, REFUND_TEXT);
    const secondDocument = await ingest(knowledgeBase, second, REFUND_TEXT);

    const forFirst = await askPlayground(knowledgeBase, first, REFUND_TEXT);
    const forSecond = await askPlayground(knowledgeBase, second, REFUND_TEXT);

    expect(forFirst.outcome).toBe('answered');
    expect(forSecond.outcome).toBe('answered');
    expect(forFirst.chunks.map((chunk) => chunk.documentId)).toEqual([firstDocument]);
    expect(forSecond.chunks.map((chunk) => chunk.documentId)).toEqual([secondDocument]);
  });
});
