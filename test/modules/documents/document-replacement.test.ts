import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { UPLOAD_RATE_LIMIT } from '../../../src/config/documents.js';
import { PLAN_LIMITS } from '../../../src/config/plans.js';
import {
  auditEvents,
  chunks,
  documents,
  jobs,
  memberships,
  type NewDocument,
  type Role,
} from '../../../src/database/schema/index.js';
import { MemoryStorage } from '../../../src/storage/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { buildChunk, buildDocument } from '../../helpers/knowledge-rows.js';
import { createRealtimeSpy, queuedEvent } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import {
  docxFixture,
  pdfFixture,
  textFixture,
  uniqueText,
  type UploadFixture,
} from '../../helpers/upload-files.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface Account {
  cookie: string;
  organizationId: string;
  userId: string;
}

let app: TestApp;
let storage: MemoryStorage;
let spy: ReturnType<typeof createRealtimeSpy>;

const fileUrl = (orgId: string, documentId: string) =>
  `/api/orgs/${orgId}/documents/${documentId}/file`;

const replace = (
  account: Account,
  documentId: string,
  fixture: UploadFixture,
  orgId = account.organizationId,
) =>
  request(app)
    .put(fileUrl(orgId, documentId))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .attach('file', fixture.content, { filename: fixture.fileName });

const createAccount = async (organizationId?: string, role?: Role): Promise<Account> => {
  const created = await signUp(app);
  if (organizationId !== undefined && role !== undefined) {
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(organizationId, created.body.user.id, role));
  }
  return {
    cookie: created.cookie,
    organizationId: organizationId ?? created.body.organization.id,
    userId: created.body.user.id,
  };
};

const insertDocument = async (
  organizationId: string,
  overrides: Partial<NewDocument> = {},
): Promise<NewDocument> => {
  const document = buildDocument(organizationId, {
    status: 'ready',
    version: 1,
    revision: 1,
    sizeBytes: 100,
    ...overrides,
  });
  await sharedDb().insert(documents).values(document);
  return document;
};

const rowOf = async (documentId: string) =>
  only(await sharedDb().select().from(documents).where(eq(documents.id, documentId)));

const ingestJobsOf = async (documentId: string) =>
  (await sharedDb().select().from(jobs)).filter(
    (job) => job.type === 'document.ingest' && job.payload['documentId'] === documentId,
  );

beforeEach(() => {
  storage = new MemoryStorage();
  spy = createRealtimeSpy();
  app = buildTestApp({ storage, realtime: spy.realtime });
});

describe('document file replacement', () => {
  it('RF-DOC-10 replacing the file publishes one queued status to the organization room', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId);

    const response = await replace(owner, document.id, pdfFixture('Policy v2.pdf'));

    expect(response.status).toBe(202);
    expect(spy.publishedTo(owner.organizationId)).toEqual([
      queuedEvent(owner.organizationId, document.id),
    ]);
  });

  it('RF-DOC-10 a refused replacement publishes nothing', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId, { sourceType: 'csv' });

    const response = await replace(owner, document.id, pdfFixture());

    expect(response.status).toBe(400);
    expect(spy.publishedTo(owner.organizationId)).toEqual([]);
  });

  it('RF-DOC-10 replacing the file keeps the old chunks live until the new version is ready', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId, { chunkCount: 1 });
    await sharedDb()
      .insert(chunks)
      .values(buildChunk(owner.organizationId, document.id, { documentVersion: 1 }));
    const fixture = pdfFixture('Policy v2.pdf');

    const response = await replace(owner, document.id, fixture);

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({
      id: document.id,
      status: 'queued',
      progress: 0,
      errorCode: null,
      version: 1,
      chunkCount: 1,
      sizeBytes: fixture.content.byteLength,
    });
    const row = await rowOf(document.id);
    expect(row).toMatchObject({ revision: 2, version: 1, status: 'queued' });
    expect(
      await sharedDb()
        .select()
        .from(chunks)
        .where(and(eq(chunks.documentId, document.id), eq(chunks.documentVersion, 1))),
    ).toHaveLength(1);
    const job = only(await ingestJobsOf(document.id));
    expect(job).toMatchObject({
      status: 'queued',
      maxAttempts: 4,
      payload: { documentId: document.id, revision: 2 },
    });
    expect(await storage.get(`orgs/${owner.organizationId}/documents/${document.id}`)).toEqual(
      fixture.content,
    );
  });

  it('RF-DOC-10 the replacement updates size, hash, source type and clears a previous failure', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId, {
      sourceType: 'pdf',
      status: 'failed',
      errorCode: 'PROCESSING_FAILED',
      progress: 40,
    });
    const fixture = textFixture('notes.md');

    const response = await replace(owner, document.id, fixture);

    expect(response.status).toBe(202);
    const row = await rowOf(document.id);
    expect(row).toMatchObject({
      sourceType: 'md',
      sizeBytes: fixture.content.byteLength,
      status: 'queued',
      errorCode: null,
      progress: 0,
    });
    expect(row.contentHash).not.toBe(document.contentHash);
    expect(row.title).toBe(document.title);
  });

  it('RF-DOC-10 storage usage reflects the new size', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId, { sizeBytes: 5000 });
    const fixture = textFixture();

    await replace(owner, document.id, fixture);
    const usage = await request(app)
      .get(`/api/orgs/${owner.organizationId}/documents/usage`)
      .set('Cookie', owner.cookie);

    expect(usage.body).toMatchObject({
      storageBytes: { used: fixture.content.byteLength },
      documents: { used: 1 },
    });
  });

  it('RF-DOC-10 an admin replaces a file and a replacement does not count as a new document', async () => {
    const owner = await createAccount();
    const admin = await createAccount(owner.organizationId, 'admin');
    const documentsAtLimit = [];
    for (let index = 0; index < PLAN_LIMITS.free.documents; index += 1) {
      documentsAtLimit.push(await insertDocument(owner.organizationId));
    }
    const target = documentsAtLimit[0];

    const response = await replace(admin, target?.id ?? '', textFixture());

    expect(response.status).toBe(202);
  });

  it('RF-DOC-05 a file identical to another document answers DOCUMENT_DUPLICATE', async () => {
    const owner = await createAccount();
    const first = await insertDocument(owner.organizationId, { contentHash: 'hash-first' });
    const second = await insertDocument(owner.organizationId);
    const fixture = textFixture();
    const created = await request(app)
      .post(`/api/orgs/${owner.organizationId}/documents`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .attach('file', fixture.content, { filename: fixture.fileName });

    const response = await replace(owner, first.id, fixture);

    expect(created.status).toBe(202);
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'DOCUMENT_DUPLICATE',
      details: { documentId: (created.body as { id: string }).id },
    });
    expect((await rowOf(first.id)).revision).toBe(1);
    expect((await rowOf(second.id)).revision).toBe(1);
    expect(await ingestJobsOf(first.id)).toEqual([]);
  });

  it('RF-DOC-05 the same bytes as the current file answer DOCUMENT_DUPLICATE with its own id', async () => {
    const owner = await createAccount();
    const fixture = textFixture();
    const created = await request(app)
      .post(`/api/orgs/${owner.organizationId}/documents`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .attach('file', fixture.content, { filename: fixture.fileName });
    const documentId = (created.body as { id: string }).id;

    const response = await replace(owner, documentId, fixture);

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({
      code: 'DOCUMENT_DUPLICATE',
      details: { documentId },
    });
    expect((await rowOf(documentId)).revision).toBe(1);
  });

  it.each(['url', 'faq'] as const)(
    'RF-DOC-10 a %s document answers INVALID_TRANSITION',
    async (sourceType) => {
      const owner = await createAccount();
      const document = await insertDocument(owner.organizationId, {
        sourceType,
        storageKey: null,
        contentHash: null,
      });

      const response = await replace(owner, document.id, textFixture());

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'INVALID_TRANSITION' });
      expect(storage.keys()).toEqual([]);
      expect((await rowOf(document.id)).revision).toBe(1);
    },
  );

  it('RF-DOC-10 a CSV document replaced by a PDF answers FILE_TYPE_NOT_ALLOWED', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId, { sourceType: 'csv' });

    const response = await replace(owner, document.id, pdfFixture());

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
    expect(storage.keys()).toEqual([]);
    expect((await rowOf(document.id)).sourceType).toBe('csv');
  });

  it('RF-DOC-10 PDF, DOCX, TXT and MD documents replace one another', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId, { sourceType: 'pdf' });

    const asDocx = await replace(owner, document.id, docxFixture());
    const asMarkdown = await replace(owner, document.id, textFixture('readme.md'));

    expect(asDocx.status).toBe(202);
    expect(asDocx.body).toMatchObject({ sourceType: 'docx' });
    expect(asMarkdown.status).toBe(202);
    expect(asMarkdown.body).toMatchObject({ sourceType: 'md' });
    expect((await rowOf(document.id)).revision).toBe(3);
  });

  it('SEG-13 the type of a replacement is decided by its bytes', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId);

    const binary = await replace(owner, document.id, {
      content: Buffer.from([0x4d, 0x5a, 0x00, 0x01]),
      fileName: 'program.pdf',
    });
    const pdfNamedTxt = await replace(owner, document.id, pdfFixture('looks-like-text.txt'));

    expect(binary.status).toBe(400);
    expect(binary.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
    expect(pdfNamedTxt.status).toBe(202);
    expect(pdfNamedTxt.body).toMatchObject({ sourceType: 'pdf' });
  });

  it('RN-07 a replacement that would pass the storage limit is refused', async () => {
    const owner = await createAccount();
    const used = PLAN_LIMITS.free.storageBytes - 10;
    await insertDocument(owner.organizationId, { sizeBytes: used });
    const target = await insertDocument(owner.organizationId, { sizeBytes: 5 });

    const refused = await replace(owner, target.id, {
      content: Buffer.alloc(11, 0x61),
      fileName: 'a.txt',
    });

    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'storageBytes', limit: PLAN_LIMITS.free.storageBytes },
    });
    expect((await rowOf(target.id)).revision).toBe(1);

    const accepted = await replace(owner, target.id, {
      content: Buffer.alloc(10, 0x62),
      fileName: 'b.txt',
    });

    expect(accepted.status).toBe(202);
  });

  it('RF-ORG-11 writes a document.replaced audit event without content', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId, { sizeBytes: 100 });
    const fixture = textFixture();

    await replace(owner, document.id, fixture);

    const event = only(
      (await sharedDb().select().from(auditEvents)).filter(
        (candidate) => candidate.type === 'document.replaced' && candidate.targetId === document.id,
      ),
    );
    expect(event).toMatchObject({
      organizationId: owner.organizationId,
      actorUserId: owner.userId,
      targetType: 'document',
      targetId: document.id,
      metadata: {
        sourceType: 'txt',
        sizeBytes: fixture.content.byteLength,
        previousSizeBytes: 100,
      },
    });
    expect(JSON.stringify(event.metadata)).not.toContain(fixture.content.toString().trim());
  });

  it('RF-DOC-10 a failed transaction leaves the row, the job and the object untouched', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId);
    const failing = new MemoryStorage();
    await failing.put(`orgs/${owner.organizationId}/documents/${document.id}`, Buffer.from('old'));
    failing.put = () => Promise.reject(new Error('storage is down'));
    app = buildTestApp({ storage: failing });

    const response = await replace(owner, document.id, textFixture());

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect((await rowOf(document.id)).revision).toBe(1);
    expect(await ingestJobsOf(document.id)).toEqual([]);
    expect(await failing.get(`orgs/${owner.organizationId}/documents/${document.id}`)).toEqual(
      Buffer.from('old'),
    );
  });

  it('RF-DOC-10 a missing file part answers VALIDATION_FAILED', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId);

    const response = await request(app)
      .put(fileUrl(owner.organizationId, document.id))
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .field('note', 'hello');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('document file replacement rate limit and access', () => {
  it('SEG-16 shares the 20 per hour upload limit', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId);

    for (let index = 0; index < UPLOAD_RATE_LIMIT.limit; index += 1) {
      await replace(owner, document.id, { content: uniqueText(), fileName: 'notes.txt' });
    }
    const limited = await replace(owner, document.id, textFixture());

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('SEG-02 an agent gets FORBIDDEN', async () => {
    const owner = await createAccount();
    const agent = await createAccount(owner.organizationId, 'agent');
    const document = await insertDocument(owner.organizationId);

    const response = await replace(agent, document.id, textFixture());

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    expect((await rowOf(document.id)).revision).toBe(1);
  });

  it("RN-01 another organization's document answers NOT_FOUND", async () => {
    const owner = await createAccount();
    const outsider = await createAccount();
    const document = await insertDocument(owner.organizationId);

    const foreignOrganization = await replace(
      outsider,
      document.id,
      textFixture(),
      owner.organizationId,
    );
    const foreignDocument = await replace(outsider, document.id, textFixture());

    expect(foreignOrganization.status).toBe(404);
    expect(foreignDocument.status).toBe(404);
    expect((await rowOf(document.id)).revision).toBe(1);
  });

  it('SEG-05 a replacement without Origin is rejected', async () => {
    const owner = await createAccount();
    const document = await insertDocument(owner.organizationId);

    const response = await request(app)
      .put(fileUrl(owner.organizationId, document.id))
      .set('Cookie', owner.cookie)
      .attach('file', uniqueText(), 'notes.txt');

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });
});
