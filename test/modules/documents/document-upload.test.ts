import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import {
  MAX_TEXT_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES,
  UPLOAD_RATE_LIMIT,
} from '../../../src/config/documents.js';
import { PLAN_LIMITS } from '../../../src/config/plans.js';
import {
  auditEvents,
  documents,
  jobs,
  memberships,
  organizations,
  type NewDocument,
  type Role,
} from '../../../src/database/schema/index.js';
import { systemClock } from '../../../src/lib/clock.js';
import { createAuditService, type AuditService } from '../../../src/modules/audit/index.js';
import { createDocumentsService } from '../../../src/modules/documents/documents.service.js';
import { MemoryStorage } from '../../../src/storage/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { buildDocument } from '../../helpers/knowledge-rows.js';
import { createRealtimeSpy, queuedEvent } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import {
  docxFixture,
  pdfFixture,
  textFixture,
  uniqueText,
  type UploadFixture,
} from '../../helpers/upload-files.js';
import { buildZip } from '../../helpers/zip-bytes.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface Account {
  cookie: string;
  organizationId: string;
  userId: string;
}

interface UploadedDocument {
  id: string;
  title: string;
  sourceType: string;
  sourceUrl: string | null;
  sizeBytes: number;
  status: string;
  progress: number;
  errorCode: string | null;
  chunkCount: number;
  isActive: boolean;
  version: number;
  createdBy: { id: string; name: string } | null;
}

const ENDPOINT_BASE = '/api/orgs';

class FailingStorage extends MemoryStorage {
  override put(): Promise<void> {
    return Promise.reject(new Error('storage is down'));
  }
}

let app: TestApp;
let storage: MemoryStorage;
let spy: ReturnType<typeof createRealtimeSpy>;

const documentsUrl = (orgId: string) => `${ENDPOINT_BASE}/${orgId}/documents`;

const withFile = (call: request.Test, fixture: UploadFixture): request.Test =>
  call.attach('file', fixture.content, {
    filename: fixture.fileName,
    ...(fixture.contentType === undefined ? {} : { contentType: fixture.contentType }),
  });

const upload = (account: Account, fixture: UploadFixture, orgId = account.organizationId) =>
  withFile(
    request(app).post(documentsUrl(orgId)).set('Origin', webOrigin).set('Cookie', account.cookie),
    fixture,
  );

const bare = (account: Account) =>
  request(app)
    .post(documentsUrl(account.organizationId))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie);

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
  const document = buildDocument(organizationId, overrides);
  await sharedDb().insert(documents).values(document);
  return document;
};

const documentsOf = (organizationId: string) =>
  sharedDb().select().from(documents).where(eq(documents.organizationId, organizationId));

const ingestJobs = async () =>
  (await sharedDb().select().from(jobs)).filter((job) => job.type === 'document.ingest');

const asDocument = (response: request.Response) => response.body as UploadedDocument;

beforeEach(() => {
  storage = new MemoryStorage();
  spy = createRealtimeSpy();
  app = buildTestApp({ storage, realtime: spy.realtime });
});

describe('document upload', () => {
  it('RF-DOC-01 uploads a PDF, stores it under orgs/{orgId}/documents/{documentId} and queues it', async () => {
    const owner = await createAccount();
    const fixture = pdfFixture('Delivery policy.pdf');

    const response = await upload(owner, fixture);

    expect(response.status).toBe(202);
    const body = asDocument(response);
    expect(body).toMatchObject({
      title: 'Delivery policy.pdf',
      sourceType: 'pdf',
      sourceUrl: null,
      sizeBytes: fixture.content.byteLength,
      status: 'queued',
      progress: 0,
      errorCode: null,
      chunkCount: 0,
      isActive: true,
      version: 0,
      createdBy: { id: owner.userId },
    });
    const key = `orgs/${owner.organizationId}/documents/${body.id}`;
    expect(storage.keys()).toEqual([key]);
    expect(await storage.get(key)).toEqual(fixture.content);
    const row = only(await documentsOf(owner.organizationId));
    expect(row).toMatchObject({ id: body.id, storageKey: key, revision: 1, version: 0 });
    expect(row.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const job = only(
      (await ingestJobs()).filter((candidate) => candidate.payload['documentId'] === body.id),
    );
    expect(job).toMatchObject({
      status: 'queued',
      maxAttempts: 4,
      payload: { documentId: body.id, revision: 1 },
    });
  });

  it.each([
    { label: 'PDF', fixture: pdfFixture(), sourceType: 'pdf' },
    { label: 'DOCX', fixture: docxFixture(), sourceType: 'docx' },
    { label: 'TXT', fixture: textFixture('notes.txt'), sourceType: 'txt' },
    { label: 'MD', fixture: textFixture('notes.md'), sourceType: 'md' },
  ])('RF-DOC-01 the owner uploads a $label file', async ({ fixture, sourceType }) => {
    const owner = await createAccount();

    const response = await upload(owner, fixture);

    expect(response.status).toBe(202);
    expect(asDocument(response)).toMatchObject({ sourceType, status: 'queued' });
  });

  it('RF-DOC-01 an admin uploads a file and is recorded as its uploader', async () => {
    const owner = await createAccount();
    const admin = await createAccount(owner.organizationId, 'admin');

    const response = await upload(admin, textFixture());

    expect(response.status).toBe(202);
    expect(asDocument(response).createdBy).toMatchObject({ id: admin.userId });
  });

  it('RF-DOC-01 removes the path and the extra length from the title', async () => {
    const owner = await createAccount();
    const longName = `${'a'.repeat(250)}.txt`;

    const nested = await upload(owner, {
      ...textFixture(),
      fileName: 'folder/sub folder/Terms.txt',
    });
    const long = await upload(owner, { ...textFixture(), fileName: longName });

    expect(asDocument(nested).title).toBe('Terms.txt');
    expect(asDocument(long).title).toHaveLength(200);
  });

  it('SEG-13 accepts or refuses a file by its bytes, not its extension or Content-Type', async () => {
    const owner = await createAccount();

    const pdfNamedTxt = await upload(owner, {
      ...pdfFixture('looks-like-text.txt'),
      contentType: 'text/plain',
    });
    const textNamedPdf = await upload(owner, {
      ...textFixture('looks-like-pdf.pdf'),
      contentType: 'application/pdf',
    });
    const binary = await upload(owner, {
      content: Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02]),
      fileName: 'program.pdf',
      contentType: 'application/pdf',
    });
    const fakeDocx = await upload(owner, {
      content: Buffer.from(buildZip([{ name: 'word/document.xml', content: '<w/>' }])),
      fileName: 'fake.docx',
    });
    const markdown = await upload(owner, { ...textFixture('readme.markdown') });

    expect(asDocument(pdfNamedTxt).sourceType).toBe('pdf');
    expect(asDocument(textNamedPdf).sourceType).toBe('txt');
    expect(asDocument(markdown).sourceType).toBe('md');
    expect(binary.status).toBe(400);
    expect(binary.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
    expect(fakeDocx.status).toBe(400);
    expect(fakeDocx.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
    expect(await documentsOf(owner.organizationId)).toHaveLength(3);
    expect(storage.keys()).toHaveLength(3);
  });

  it('SEG-16 an upload over 10 MB is cut off with DOCUMENT_TOO_LARGE and nothing is stored', async () => {
    const owner = await createAccount();
    const oversized = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.alloc(MAX_UPLOAD_BYTES, 0x61),
    ]);

    const response = await upload(owner, { content: oversized, fileName: 'huge.pdf' });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'DOCUMENT_TOO_LARGE',
      details: { limitBytes: MAX_UPLOAD_BYTES },
    });
    expect(storage.keys()).toEqual([]);
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });

  it('SEG-16 accepts a PDF of exactly 10 MB', async () => {
    const owner = await createAccount();
    const header = Buffer.from('%PDF-1.4\n');
    const exact = Buffer.concat([header, Buffer.alloc(MAX_UPLOAD_BYTES - header.byteLength, 0x61)]);

    const response = await upload(owner, { content: exact, fileName: 'exact.pdf' });

    expect(response.status).toBe(202);
    expect(asDocument(response).sizeBytes).toBe(MAX_UPLOAD_BYTES);
  });

  it('SEG-16 a TXT over 2 MB answers DOCUMENT_TOO_LARGE', async () => {
    const owner = await createAccount();

    const response = await upload(owner, {
      content: Buffer.alloc(MAX_TEXT_UPLOAD_BYTES + 1, 0x61),
      fileName: 'long.txt',
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'DOCUMENT_TOO_LARGE',
      details: { kind: 'txt', limitBytes: MAX_TEXT_UPLOAD_BYTES },
    });
    expect(storage.keys()).toEqual([]);
  });

  it('SEG-16 a body that is not multipart, has no file part, two files or an extra part is VALIDATION_FAILED', async () => {
    const owner = await createAccount();
    const second = uniqueText();

    const json = await bare(owner).send({ file: 'text' });
    const empty = await bare(owner);
    const noFile = await bare(owner).field('note', 'hello');
    const twoFiles = await withFile(upload(owner, textFixture()), {
      content: second,
      fileName: 'second.txt',
    });
    const extraField = await upload(owner, textFixture()).field('note', 'hello');
    const wrongName = await bare(owner).attach('upload', uniqueText(), 'notes.txt');

    for (const response of [json, empty, noFile, twoFiles, extraField, wrongName]) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(storage.keys()).toEqual([]);
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });

  it('RF-DOC-05 uploading the same file again answers DOCUMENT_DUPLICATE with the existing id', async () => {
    const owner = await createAccount();
    const fixture = pdfFixture('first.pdf');
    const first = await upload(owner, fixture);

    const again = await upload(owner, { ...fixture, fileName: 'renamed.pdf' });

    expect(first.status).toBe(202);
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: 'DOCUMENT_DUPLICATE',
      details: { documentId: asDocument(first).id },
    });
    expect(await documentsOf(owner.organizationId)).toHaveLength(1);
    expect(storage.keys()).toHaveLength(1);
    expect(spy.publishedTo(owner.organizationId)).toHaveLength(1);
  });

  it('RF-DOC-05 the same file in another organization is accepted', async () => {
    const first = await createAccount();
    const second = await createAccount();
    const fixture = pdfFixture();

    const inFirst = await upload(first, fixture);
    const inSecond = await upload(second, fixture);

    expect(inFirst.status).toBe(202);
    expect(inSecond.status).toBe(202);
    expect(asDocument(inSecond).id).not.toBe(asDocument(inFirst).id);
  });
});

describe('document upload realtime status', () => {
  it('RF-DOC-01 publishes one queued status to the organization room after the upload', async () => {
    const owner = await createAccount();
    const other = await createAccount();

    const response = await upload(owner, textFixture());

    expect(response.status).toBe(202);
    expect(spy.publishedTo(owner.organizationId)).toEqual([
      queuedEvent(owner.organizationId, asDocument(response).id),
    ]);
    expect(spy.publishedTo(other.organizationId)).toEqual([]);
  });

  it('RF-DOC-01 publishes nothing when the upload is refused', async () => {
    const owner = await createAccount();

    const response = await upload(owner, {
      fileName: 'program.pdf',
      content: Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02]),
    });

    expect(response.status).toBe(400);
    expect(spy.publishedTo(owner.organizationId)).toEqual([]);
  });

  it('RF-DOC-01 publishes nothing when the upload fails after the file was stored', async () => {
    const failing = createRealtimeSpy();
    app = buildTestApp({ storage: new FailingStorage(), realtime: failing.realtime });
    const owner = await createAccount();

    const response = await upload(owner, textFixture());

    expect(response.status).toBe(500);
    expect(failing.events).toEqual([]);
  });
});

describe('document upload plan limits', () => {
  it('RN-07 refuses the 6th document on Free with PLAN_LIMIT_REACHED', async () => {
    const owner = await createAccount();
    for (let index = 0; index < PLAN_LIMITS.free.documents; index += 1) {
      await insertDocument(owner.organizationId, { status: 'failed' });
    }

    const response = await upload(owner, textFixture());

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'documents', limit: 5, used: 5 },
    });
    expect(storage.keys()).toEqual([]);
    expect(await documentsOf(owner.organizationId)).toHaveLength(5);
  });

  it('RN-07 a Pro organization keeps accepting documents past the Free limit', async () => {
    const owner = await createAccount();
    await sharedDb()
      .update(organizations)
      .set({ plan: 'pro' })
      .where(eq(organizations.id, owner.organizationId));
    for (let index = 0; index < PLAN_LIMITS.free.documents; index += 1) {
      await insertDocument(owner.organizationId);
    }

    const response = await upload(owner, textFixture());

    expect(response.status).toBe(202);
  });

  it('RN-07 refuses a file that would pass the storage limit', async () => {
    const owner = await createAccount();
    const used = PLAN_LIMITS.free.storageBytes - 10;
    await insertDocument(owner.organizationId, { sizeBytes: used });

    const response = await upload(owner, { content: Buffer.alloc(11, 0x61), fileName: 'a.txt' });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'storageBytes', limit: PLAN_LIMITS.free.storageBytes, used },
    });
    expect(storage.keys()).toEqual([]);
  });

  it('RN-07 accepts a file that exactly fills the storage limit', async () => {
    const owner = await createAccount();
    await insertDocument(owner.organizationId, { sizeBytes: PLAN_LIMITS.free.storageBytes - 10 });

    const response = await upload(owner, { content: Buffer.alloc(10, 0x61), fileName: 'a.txt' });

    expect(response.status).toBe(202);
  });

  it('RN-07 refuses uploads once the chunk limit is reached', async () => {
    const owner = await createAccount();
    await insertDocument(owner.organizationId, {
      status: 'ready',
      version: 1,
      chunkCount: PLAN_LIMITS.free.chunks,
    });

    const response = await upload(owner, textFixture());

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'chunks', limit: 2000, used: 2000 },
    });
    expect(storage.keys()).toEqual([]);
  });

  it('RN-07 counts inactive documents and documents of the organization only', async () => {
    const owner = await createAccount();
    const other = await createAccount();
    for (let index = 0; index < PLAN_LIMITS.free.documents - 1; index += 1) {
      await insertDocument(owner.organizationId, { isActive: false });
    }
    for (let index = 0; index < PLAN_LIMITS.free.documents; index += 1) {
      await insertDocument(other.organizationId);
    }

    const last = await upload(owner, textFixture());
    const over = await upload(owner, textFixture());

    expect(last.status).toBe(202);
    expect(over.status).toBe(422);
    expect(over.body).toMatchObject({ details: { resource: 'documents', used: 5 } });
  });
});

describe('document upload side effects', () => {
  it('SEG-09 an upload writes a document.created audit event without content', async () => {
    const owner = await createAccount();
    const fixture = { content: Buffer.from(`secret handbook ${uuidv7()}`), fileName: 'hb.txt' };

    const created = asDocument(await upload(owner, fixture));

    const events = await sharedDb()
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, owner.organizationId),
          eq(auditEvents.type, 'document.created'),
        ),
      );
    const event = only(events);
    expect(event).toMatchObject({
      actorUserId: owner.userId,
      targetType: 'document',
      targetId: created.id,
      metadata: { title: 'hb.txt', sourceType: 'txt', sizeBytes: fixture.content.byteLength },
    });
    expect(JSON.stringify(event.metadata)).not.toContain('secret handbook');
  });

  it('RF-DOC-01 the job is enqueued in the same transaction: a failing audit leaves no row, no job and no object', async () => {
    const owner = await createAccount();
    const failingAudit: AuditService = {
      ...createAuditService({ clock: systemClock }),
      record: () => Promise.reject(new Error('audit is down')),
    };
    const service = createDocumentsService({
      db: sharedDb(),
      clock: systemClock,
      storage,
      audit: failingAudit,
      logger: createLogger({ level: 'silent' }),
    });
    const jobsBefore = (await ingestJobs()).length;

    await expect(
      service.upload(
        {
          userId: owner.userId,
          organization: { id: owner.organizationId, plan: 'free' },
          ip: undefined,
        },
        { fileName: 'a.txt', content: uniqueText() },
      ),
    ).rejects.toThrow('audit is down');

    expect(await documentsOf(owner.organizationId)).toEqual([]);
    expect(await ingestJobs()).toHaveLength(jobsBefore);
    expect(storage.keys()).toEqual([]);
  });

  it('RF-DOC-01 a storage failure answers INTERNAL_ERROR and leaves no row or job', async () => {
    app = buildTestApp({ storage: new FailingStorage() });
    const owner = await createAccount();
    const jobsBefore = (await ingestJobs()).length;

    const response = await upload(owner, textFixture());

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(await documentsOf(owner.organizationId)).toEqual([]);
    expect(await ingestJobs()).toHaveLength(jobsBefore);
  });
});

describe('document upload rate limit and access', () => {
  it('SEG-16 answers RATE_LIMITED on the 21st upload in an hour for one organization only', async () => {
    const owner = await createAccount();
    const other = await createAccount();
    expect(UPLOAD_RATE_LIMIT).toEqual({ windowMs: 3_600_000, limit: 20 });

    const statuses: number[] = [];
    for (let index = 0; index < UPLOAD_RATE_LIMIT.limit; index += 1) {
      statuses.push((await upload(owner, textFixture())).status);
    }
    const limited = await upload(owner, textFixture());
    const unaffected = await upload(other, textFixture());

    expect(statuses.every((status) => status === 202 || status === 422)).toBe(true);
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(unaffected.status).toBe(202);
  });

  it('SEG-02 an agent gets FORBIDDEN', async () => {
    const owner = await createAccount();
    const agent = await createAccount(owner.organizationId, 'agent');

    const response = await upload(agent, textFixture());

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(storage.keys()).toEqual([]);
  });

  it('RN-01 uploading to another organization answers NOT_FOUND', async () => {
    const owner = await createAccount();
    const outsider = await createAccount();

    const response = await upload(outsider, textFixture(), owner.organizationId);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(storage.keys()).toEqual([]);
  });

  it('SEG-05 an upload without Origin is rejected', async () => {
    const owner = await createAccount();

    const response = await withFile(
      request(app).post(documentsUrl(owner.organizationId)).set('Cookie', owner.cookie),
      textFixture(),
    );

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    expect(storage.keys()).toEqual([]);
  });

  it('RF-DOC-01 an upload without a session answers UNAUTHENTICATED', async () => {
    const owner = await createAccount();

    const response = await withFile(
      request(app).post(documentsUrl(owner.organizationId)).set('Origin', webOrigin),
      textFixture(),
    );

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});
