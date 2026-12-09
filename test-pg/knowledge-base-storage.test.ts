import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Database } from '../src/database/client.js';
import {
  chunks,
  documents,
  jobs,
  kbVersions,
  organizations,
} from '../src/database/schema/index.js';
import { documentKey, organizationPrefix, type MemoryStorage } from '../src/storage/index.js';
import {
  deleteOrganization,
  importFaqCsv,
  removeDocument,
} from '../test/helpers/document-requests.js';
import { findDocumentRow } from '../test/helpers/ingestion-harness.js';
import { TEST_PASSWORD } from '../test/helpers/signup.js';
import { faqCsvFixture } from '../test/helpers/upload-files.js';
import {
  chunksOf,
  KNOWLEDGE_BASE_TIMEOUT_MS,
  registerOwner,
  uploadRefundPdf,
  useKnowledgeBase,
} from './helpers/knowledge-base-harness.js';

const open = useKnowledgeBase();

const keysUnder = (storage: MemoryStorage, organizationId: string) =>
  storage.keys().filter((key) => key.startsWith(organizationPrefix(organizationId)));

const rowCountsOf = async (db: Database, organizationId: string) => {
  const [organizationRows, documentRows, chunkRows, versionRows] = await Promise.all([
    db.select().from(organizations).where(eq(organizations.id, organizationId)),
    db.select().from(documents).where(eq(documents.organizationId, organizationId)),
    db.select().from(chunks).where(eq(chunks.organizationId, organizationId)),
    db.select().from(kbVersions).where(eq(kbVersions.organizationId, organizationId)),
  ]);
  return {
    organizations: organizationRows.length,
    documents: documentRows.length,
    chunks: chunkRows.length,
    kbVersions: versionRows.length,
  };
};

describe('knowledge base storage', { timeout: KNOWLEDGE_BASE_TIMEOUT_MS }, () => {
  it('RN-20 test-pg: after deletion no chunk of the document remains', async () => {
    const knowledgeBase = await open();
    const { app, db, storage, drainJobs } = knowledgeBase;
    const owner = await registerOwner(app);
    const keptId = await uploadRefundPdf(knowledgeBase, owner);
    const removedId = await uploadRefundPdf(knowledgeBase, owner);
    await drainJobs();
    const keptChunks = await chunksOf(db, keptId);
    expect((await chunksOf(db, removedId)).length).toBeGreaterThan(0);
    const queuedId = await uploadRefundPdf(knowledgeBase, owner);

    const removed = await removeDocument(app, owner, removedId);
    const removedWhileQueued = await removeDocument(app, owner, queuedId);
    await drainJobs();

    expect(removed.status).toBe(204);
    expect(removedWhileQueued.status).toBe(204);
    for (const documentId of [removedId, queuedId]) {
      expect(await chunksOf(db, documentId)).toEqual([]);
      expect(await db.select().from(documents).where(eq(documents.id, documentId))).toEqual([]);
      expect(await storage.get(documentKey(owner.organizationId, documentId))).toBeUndefined();
    }
    expect(await chunksOf(db, keptId)).toEqual(keptChunks);
    expect(await findDocumentRow(db, keptId)).toMatchObject({ status: 'ready' });
    expect((await rowCountsOf(db, owner.organizationId)).chunks).toBe(keptChunks.length);
    expect(storage.keys()).toEqual([documentKey(owner.organizationId, keptId)]);
    const finished = await db.select().from(jobs);
    expect(finished.every((job) => job.status === 'done')).toBe(true);
  });

  it('RF-ORG-10 test-pg: organization purge removes rows and objects', async () => {
    const knowledgeBase = await open();
    const { app, db, storage, drainJobs } = knowledgeBase;
    const doomed = await registerOwner(app);
    const survivor = await registerOwner(app);
    for (const owner of [doomed, survivor]) {
      await uploadRefundPdf(knowledgeBase, owner);
      const imported = await importFaqCsv(app, owner, faqCsvFixture('faq.csv', 2));
      expect(imported.status).toBe(202);
    }
    await drainJobs();
    const survivorCounts = await rowCountsOf(db, survivor.organizationId);
    expect(await rowCountsOf(db, doomed.organizationId)).toMatchObject({
      organizations: 1,
      documents: 2,
    });
    expect(keysUnder(storage, doomed.organizationId)).toHaveLength(2);

    const response = await deleteOrganization(app, doomed, {
      name: doomed.organizationName,
      password: TEST_PASSWORD,
    });
    await drainJobs();

    expect(response.status).toBe(204);
    expect(await rowCountsOf(db, doomed.organizationId)).toEqual({
      organizations: 0,
      documents: 0,
      chunks: 0,
      kbVersions: 0,
    });
    expect(keysUnder(storage, doomed.organizationId)).toEqual([]);
    expect(await rowCountsOf(db, survivor.organizationId)).toEqual(survivorCounts);
    expect(storage.keys()).toHaveLength(2);
  });
});
