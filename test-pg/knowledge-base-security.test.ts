import { describe, expect, it } from 'vitest';
import { chunks, documents, jobs } from '../src/database/schema/index.js';
import {
  acceptedDocumentId,
  importUrl,
  uploadDocument,
} from '../test/helpers/document-requests.js';
import { findDocumentRow } from '../test/helpers/ingestion-harness.js';
import {
  PUBLIC_IP,
  redirectReply,
  resolverFor,
  scripted,
  stubFetchPage,
} from '../test/helpers/stub-transport.js';
import { docxBombFixture, renamedBinaryFixture } from '../test/helpers/upload-files.js';
import {
  KNOWLEDGE_BASE_TIMEOUT_MS,
  registerOwner,
  useKnowledgeBase,
} from './helpers/knowledge-base-harness.js';

const open = useKnowledgeBase();

describe('knowledge base security', { timeout: KNOWLEDGE_BASE_TIMEOUT_MS }, () => {
  it('SEG-13 test-pg: a DOCX bomb and a non-PDF renamed .pdf are refused before storage', async () => {
    const { app, db, storage, drainJobs } = await open();
    const owner = await registerOwner(app);

    const bomb = await uploadDocument(app, owner, docxBombFixture());
    const renamed = await uploadDocument(app, owner, renamedBinaryFixture());
    await drainJobs();

    expect(bomb.status).toBe(400);
    expect(bomb.body).toMatchObject({
      code: 'FILE_TYPE_NOT_ALLOWED',
      details: { reason: 'uncompressed_too_large' },
    });
    expect(renamed.status).toBe(400);
    expect(renamed.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
    expect(storage.keys()).toEqual([]);
    expect(await db.select().from(documents)).toEqual([]);
    expect(await db.select().from(jobs)).toEqual([]);
  });

  it('SEG-12 test-pg: a URL resolving to a private address never becomes ready', async () => {
    const importTime = resolverFor({
      'internal.example.com': ['10.0.0.7'],
      'rebind.example.com': [PUBLIC_IP],
      'docs.example.com': [PUBLIC_IP],
    });
    const fetchTime = resolverFor({
      'rebind.example.com': ['10.0.0.7'],
      'docs.example.com': [PUBLIC_IP],
    });
    const { transport, requests } = scripted([redirectReply('http://169.254.169.254/latest')]);
    const { app, db, storage, drainJobs } = await open({
      fetchPage: stubFetchPage(transport, fetchTime),
      urlResolver: importTime,
    });
    const owner = await registerOwner(app);

    const direct = await importUrl(app, owner, 'https://internal.example.com/admin');
    expect(direct.status).toBe(400);
    expect(direct.body).toMatchObject({ code: 'URL_BLOCKED' });
    expect(await db.select().from(documents)).toEqual([]);
    expect(await db.select().from(jobs)).toEqual([]);

    const rebinding = acceptedDocumentId(
      await importUrl(app, owner, 'https://rebind.example.com/'),
    );
    const redirecting = acceptedDocumentId(
      await importUrl(app, owner, 'https://docs.example.com/help/moved'),
    );
    await drainJobs();

    for (const documentId of [rebinding, redirecting]) {
      expect(await findDocumentRow(db, documentId)).toMatchObject({
        status: 'failed',
        errorCode: 'URL_BLOCKED',
        version: 0,
        chunkCount: 0,
      });
    }
    expect(requests.map((entry) => entry.href)).toEqual(['https://docs.example.com/help/moved']);
    expect(await db.select().from(chunks)).toEqual([]);
    expect(storage.keys()).toEqual([]);
  });
});
