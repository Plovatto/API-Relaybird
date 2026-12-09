import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { chunks, documents, organizations } from '../src/database/schema/index.js';
import { findNearestChunks } from '../src/modules/retrieval/retrieval.repository.js';
import { searchChunks } from '../src/modules/retrieval/search.js';
import { buildOrganization } from '../test/helpers/identity-rows.js';
import { buildAngledEmbedding, buildChunk, buildDocument } from '../test/helpers/knowledge-rows.js';
import { createPgTestDb } from './helpers/pg-test-db.js';

const CHUNK_COUNT = 5000;
const INSERT_BATCH = 500;
const SEARCH_BUDGET_MS = 500;
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

const seed = async () => {
  const testDb = await createPgTestDb();
  closers.push(testDb.close);
  const { db } = testDb;
  const organization = buildOrganization();
  await db.insert(organizations).values(organization);
  const document = buildDocument(organization.id, { version: 1 });
  await db.insert(documents).values(document);
  const rows = Array.from({ length: CHUNK_COUNT }, (_, position) =>
    buildChunk(organization.id, document.id, {
      position,
      content: `chunk ${String(position)}`,
      embedding: buildAngledEmbedding((position / CHUNK_COUNT) * Math.PI),
    }),
  );
  for (let start = 0; start < rows.length; start += INSERT_BATCH) {
    await db.insert(chunks).values(rows.slice(start, start + INSERT_BATCH));
  }
  await db.execute(sql`ANALYZE chunks`);
  return { db, organization };
};

describe('chunk vector search on Postgres', { timeout: 120_000 }, () => {
  it('RF-AI-03 test-pg: the vector query plan uses the HNSW index', async () => {
    const { db } = await seed();
    const literal = sql.raw(`'${JSON.stringify(buildAngledEmbedding(0))}'::vector`);

    const plan = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      const explained = await tx.execute(
        sql`EXPLAIN SELECT id FROM chunks ORDER BY embedding <=> ${literal} LIMIT 6`,
      );
      return explained.rows.map((row) => String(row['QUERY PLAN'])).join('\n');
    });

    expect(plan).toContain('chunks_embedding_hnsw_idx');
  });

  it('RNF-03 test-pg: search over 5,000 chunks answers within the informational budget', async () => {
    const { db, organization } = await seed();
    const embedding = buildAngledEmbedding(0.001);
    await findNearestChunks(db, organization.id, embedding, 6);

    const startedAt = performance.now();
    const matches = await searchChunks(db, organization.id, embedding);
    const elapsedMs = performance.now() - startedAt;

    expect(matches).toHaveLength(6);
    expect(matches[0]?.content).toBe('chunk 0');
    expect(elapsedMs).toBeLessThan(SEARCH_BUDGET_MS);
  });
});
