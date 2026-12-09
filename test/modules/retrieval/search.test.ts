import { afterEach, describe, expect, it } from 'vitest';
import type { Database } from '../../../src/database/client.js';
import { chunks, documents, organizations } from '../../../src/database/schema/index.js';
import { searchChunks } from '../../../src/modules/retrieval/search.js';
import { buildOrganization } from '../../helpers/identity-rows.js';
import {
  buildAngledEmbedding,
  buildChunk,
  buildDocument,
  buildEmbedding,
} from '../../helpers/knowledge-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  await testDb.db.insert(organizations).values([orgA, orgB]);
  return { db: testDb.db, orgA, orgB };
};

const addDocument = async (
  db: Database,
  organizationId: string,
  overrides: Parameters<typeof buildDocument>[1] = {},
) => {
  const document = buildDocument(organizationId, { version: 1, ...overrides });
  await db.insert(documents).values(document);
  return document;
};

const query = buildEmbedding();

describe('searchChunks on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RF-AI-03 returns the 6 closest chunks in score order with score = 1 - distance', async () => {
    const { db, orgA } = await openDb();
    const document = await addDocument(db, orgA.id, {
      title: 'Delivery policy',
      sourceUrl: 'https://example.com/delivery',
    });
    const angles = [0.7, 0.2, 0, 0.5, 0.1, 0.4, 0.3, 0.6];
    await db.insert(chunks).values(
      angles.map((angle, position) =>
        buildChunk(orgA.id, document.id, {
          position,
          content: `chunk at ${String(angle)}`,
          embedding: buildAngledEmbedding(angle),
        }),
      ),
    );

    const matches = await searchChunks(db, orgA.id, query);

    expect(matches.map((match) => match.content)).toEqual([
      'chunk at 0',
      'chunk at 0.1',
      'chunk at 0.2',
      'chunk at 0.3',
      'chunk at 0.4',
      'chunk at 0.5',
    ]);
    matches.forEach((match, index) => {
      expect(match.score).toBeCloseTo(Math.cos(index * 0.1), 5);
      expect(match).toMatchObject({
        documentId: document.id,
        documentTitle: 'Delivery policy',
        sourceUrl: 'https://example.com/delivery',
      });
      expect(match.chunkId).toEqual(expect.any(String));
    });
  });

  it('RF-AI-03 honors a smaller limit', async () => {
    const { db, orgA } = await openDb();
    const document = await addDocument(db, orgA.id);
    await db
      .insert(chunks)
      .values(
        [0, 0.1, 0.2].map((angle, position) =>
          buildChunk(orgA.id, document.id, { position, embedding: buildAngledEmbedding(angle) }),
        ),
      );

    const matches = await searchChunks(db, orgA.id, query, { limit: 2 });

    expect(matches).toHaveLength(2);
  });

  it('RN-08 chunks of an inactive document are never returned', async () => {
    const { db, orgA } = await openDb();
    const inactive = await addDocument(db, orgA.id, { isActive: false });
    const active = await addDocument(db, orgA.id);
    await db
      .insert(chunks)
      .values([
        buildChunk(orgA.id, inactive.id, { content: 'inactive' }),
        buildChunk(orgA.id, active.id, { content: 'active', embedding: buildAngledEmbedding(0.5) }),
      ]);

    const matches = await searchChunks(db, orgA.id, query);

    expect(matches.map((match) => match.content)).toEqual(['active']);
  });

  it('RN-08 chunks of a never-indexed document (version 0) are never returned', async () => {
    const { db, orgA } = await openDb();
    const unindexed = await addDocument(db, orgA.id, { version: 0, status: 'processing' });
    await db
      .insert(chunks)
      .values(buildChunk(orgA.id, unindexed.id, { documentVersion: 0, content: 'unindexed' }));

    const matches = await searchChunks(db, orgA.id, query);

    expect(matches).toEqual([]);
  });

  it("RN-08 only the live version's chunks are returned while a refresh is processing", async () => {
    const { db, orgA } = await openDb();
    const refreshing = await addDocument(db, orgA.id, { status: 'processing', revision: 2 });
    await db.insert(chunks).values([
      buildChunk(orgA.id, refreshing.id, { documentVersion: 1, content: 'live' }),
      buildChunk(orgA.id, refreshing.id, {
        documentVersion: 2,
        position: 1,
        content: 'pending',
      }),
    ]);

    const matches = await searchChunks(db, orgA.id, query);

    expect(matches.map((match) => match.content)).toEqual(['live']);
  });

  it('RN-01 chunks of another organization are never returned', async () => {
    const { db, orgA, orgB } = await openDb();
    const own = await addDocument(db, orgA.id);
    const foreign = await addDocument(db, orgB.id);
    await db
      .insert(chunks)
      .values([
        buildChunk(orgA.id, own.id, { content: 'own', embedding: buildAngledEmbedding(0.5) }),
        buildChunk(orgB.id, foreign.id, { content: 'foreign' }),
      ]);

    const matches = await searchChunks(db, orgA.id, query);

    expect(matches.map((match) => match.content)).toEqual(['own']);
  });

  it('RN-01 an organization without chunks gets an empty list', async () => {
    const { db, orgA, orgB } = await openDb();
    const foreign = await addDocument(db, orgB.id);
    await db.insert(chunks).values(buildChunk(orgB.id, foreign.id));

    const matches = await searchChunks(db, orgA.id, query);

    expect(matches).toEqual([]);
  });
});
