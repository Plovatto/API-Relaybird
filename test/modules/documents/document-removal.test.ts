import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import {
  auditEvents,
  chunks,
  documents,
  faqEntries,
  jobs,
  kbVersions,
  memberships,
  type NewDocument,
  type Role,
} from '../../../src/database/schema/index.js';
import { createAuditService } from '../../../src/modules/audit/index.js';
import { createDocumentsService } from '../../../src/modules/documents/documents.service.js';
import {
  createStorageDeleteHandler,
  documentKey,
  MemoryStorage,
} from '../../../src/storage/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { buildJobContext } from '../../helpers/job-context.js';
import { buildChunk, buildDocument, buildFaqEntry } from '../../helpers/knowledge-rows.js';
import { createRealtimeSpy, queuedEvent } from '../../helpers/realtime-spy.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface Account {
  cookie: string;
  organizationId: string;
  userId: string;
}

let app: TestApp;
let owner: Account;
let admin: Account;
let agent: Account;
const spy = createRealtimeSpy();

const documentUrl = (orgId: string, id: string, suffix = '') =>
  `/api/orgs/${orgId}/documents/${id}${suffix}`;

const remove = (account: Account, id: string, orgId = account.organizationId) =>
  request(app)
    .delete(documentUrl(orgId, id))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie);

const reprocess = (account: Account, id: string, orgId = account.organizationId) =>
  request(app)
    .post(documentUrl(orgId, id, '/reprocess'))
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

const jobsOfType = async (type: string) =>
  (await sharedDb().select().from(jobs).where(eq(jobs.type, type))).filter(
    (job) => job.status === 'queued',
  );

const kbVersionOf = async (organizationId: string): Promise<number | undefined> => {
  const [row] = await sharedDb()
    .select()
    .from(kbVersions)
    .where(eq(kbVersions.organizationId, organizationId));
  return row?.version;
};

const chunksOf = (documentId: string) =>
  sharedDb().select().from(chunks).where(eq(chunks.documentId, documentId));

beforeAll(async () => {
  app = buildTestApp({ realtime: spy.realtime });
  owner = await createAccount();
  admin = await createAccount(owner.organizationId, 'admin');
  agent = await createAccount(owner.organizationId, 'agent');
});

describe('document deletion', () => {
  it('RN-20 deleting a document removes its chunks in the same transaction', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { version: 1, chunkCount: 2 });
    await sharedDb()
      .insert(chunks)
      .values([
        buildChunk(org.organizationId, document.id, { position: 0 }),
        buildChunk(org.organizationId, document.id, { position: 1 }),
      ]);

    const response = await remove(org, document.id);

    expect(response.status).toBe(204);
    expect(await chunksOf(document.id)).toHaveLength(0);
    expect(
      await sharedDb().select().from(documents).where(eq(documents.id, document.id)),
    ).toHaveLength(0);
  });

  it('RN-20 a failing audit write rolls back the deletion and keeps every chunk', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { version: 1, chunkCount: 1 });
    await sharedDb().insert(chunks).values(buildChunk(org.organizationId, document.id));
    const failingAudit = {
      ...createAuditService({ clock: () => new Date() }),
      record: () => Promise.reject(new Error('audit write failed')),
    };
    const service = createDocumentsService({
      db: sharedDb(),
      clock: () => new Date(),
      storage: new MemoryStorage(),
      audit: failingAudit,
      logger: createLogger({ level: 'silent' }),
    });

    await expect(
      service.remove({ userId: org.userId, organizationId: org.organizationId }, document.id),
    ).rejects.toThrow('audit write failed');

    expect(await chunksOf(document.id)).toHaveLength(1);
    expect(
      await sharedDb().select().from(documents).where(eq(documents.id, document.id)),
    ).toHaveLength(1);
    expect(await kbVersionOf(org.organizationId)).toBeUndefined();
  });

  it('RF-DOC-12 the stored file is deleted by a job', async () => {
    const org = await createAccount();
    const key = documentKey(org.organizationId, 'stored-document');
    const document = await insertDocument(org.organizationId, { storageKey: key });
    const storage = new MemoryStorage();
    await storage.put(key, Buffer.from('content'));

    await remove(org, document.id);

    const queued = (await jobsOfType('storage.delete')).filter((job) => job.payload['key'] === key);
    expect(queued).toHaveLength(1);
    expect(storage.keys()).toEqual([key]);
    await createStorageDeleteHandler(storage)(buildJobContext('storage.delete', { key }));
    expect(storage.keys()).toEqual([]);
  });

  it('RF-DOC-12 a document without a stored file enqueues no storage job', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { storageKey: null });

    await remove(org, document.id);

    const stored = (await jobsOfType('storage.delete')).filter((job) =>
      String(job.payload['key']).includes(org.organizationId),
    );
    expect(stored).toHaveLength(0);
  });

  it('RF-ORG-11 deletion writes a document.deleted audit event without content', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, {
      title: 'Old policy',
      sourceType: 'docx',
      sizeBytes: 321,
    });

    await remove(org, document.id);

    const events = (
      await sharedDb()
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, org.organizationId))
    ).filter((event) => event.type === 'document.deleted');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actorUserId: org.userId,
      targetType: 'document',
      targetId: document.id,
      metadata: { title: 'Old policy', sourceType: 'docx', sizeBytes: 321 },
    });
  });

  it('RF-DOC-12 deletion bumps the knowledge base version', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId);

    await remove(org, document.id);

    expect(await kbVersionOf(org.organizationId)).toBe(1);
  });

  it('RF-DOC-12 the FAQ entries of a deleted FAQ document are gone', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { sourceType: 'faq' });
    await sharedDb().insert(faqEntries).values(buildFaqEntry(org.organizationId, document.id));

    await remove(org, document.id);

    expect(
      await sharedDb().select().from(faqEntries).where(eq(faqEntries.documentId, document.id)),
    ).toHaveLength(0);
  });

  it('RF-DOC-12 deleting twice answers NOT_FOUND the second time', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId);

    expect((await remove(org, document.id)).status).toBe(204);
    const second = await remove(org, document.id);

    expect(second.status).toBe(404);
    expect(second.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SEG-02 owner and admin delete, an agent gets FORBIDDEN', async () => {
    const byOwner = await insertDocument(owner.organizationId);
    const byAdmin = await insertDocument(owner.organizationId);
    const kept = await insertDocument(owner.organizationId);

    expect((await remove(owner, byOwner.id)).status).toBe(204);
    expect((await remove(admin, byAdmin.id)).status).toBe(204);
    const forbidden = await remove(agent, kept.id);

    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(await sharedDb().select().from(documents).where(eq(documents.id, kept.id))).toHaveLength(
      1,
    );
  });

  it('RN-01 a document id from another organization answers NOT_FOUND and nothing is deleted', async () => {
    const other = await createAccount();
    const document = await insertDocument(other.organizationId);

    const own = await remove(owner, document.id);
    const foreign = await remove(owner, document.id, other.organizationId);

    expect(own.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(
      await sharedDb().select().from(documents).where(eq(documents.id, document.id)),
    ).toHaveLength(1);
  });
});

describe('document reprocessing', () => {
  it('RF-DOC-09 reprocessing publishes one queued status to the organization room', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { status: 'failed', revision: 2 });

    const response = await reprocess(org, document.id);

    expect(response.status).toBe(202);
    expect(spy.publishedTo(org.organizationId)).toEqual([
      queuedEvent(org.organizationId, document.id),
    ]);
  });

  it('RF-DOC-09 a refused reprocess publishes nothing', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, {
      status: 'ready',
      sourceType: 'pdf',
    });

    const response = await reprocess(org, document.id);

    expect(response.status).toBe(400);
    expect(spy.publishedTo(org.organizationId)).toEqual([]);
  });

  it('RF-DOC-09 reprocessing a failed document queues a new revision', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, {
      status: 'failed',
      errorCode: 'PROCESSING_FAILED',
      progress: 40,
      revision: 2,
    });

    const response = await reprocess(org, document.id);

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({
      id: document.id,
      status: 'queued',
      progress: 0,
      errorCode: null,
    });
    const [row] = await sharedDb().select().from(documents).where(eq(documents.id, document.id));
    expect(row).toMatchObject({ revision: 3, status: 'queued', errorCode: null });
    const queued = (await jobsOfType('document.ingest')).filter(
      (job) => job.payload['documentId'] === document.id,
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      payload: { documentId: document.id, revision: 3 },
      maxAttempts: 4,
    });
  });

  it('RF-DOC-09 reprocessing keeps the current chunks live until the new version is ready', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, {
      status: 'failed',
      errorCode: 'URL_UNREACHABLE',
      sourceType: 'url',
      version: 1,
      revision: 2,
      chunkCount: 1,
    });
    await sharedDb().insert(chunks).values(buildChunk(org.organizationId, document.id));

    const response = await reprocess(org, document.id);

    expect(response.body).toMatchObject({ version: 1, chunkCount: 1 });
    const [row] = await sharedDb().select().from(documents).where(eq(documents.id, document.id));
    expect(row).toMatchObject({ version: 1 });
    expect(await chunksOf(document.id)).toHaveLength(1);
  });

  it('RF-DOC-09 reprocessing a ready URL document is allowed', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, {
      status: 'ready',
      sourceType: 'url',
      sourceUrl: 'https://example.com/help',
      version: 1,
      revision: 1,
    });

    const response = await reprocess(org, document.id);

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({ status: 'queued' });
  });

  it.each([
    { status: 'ready', sourceType: 'pdf' },
    { status: 'processing', sourceType: 'url' },
    { status: 'queued', sourceType: 'pdf' },
  ] as const)(
    'RF-DOC-09 reprocessing a $status $sourceType document answers INVALID_TRANSITION',
    async ({ status, sourceType }) => {
      const org = await createAccount();
      const document = await insertDocument(org.organizationId, { status, sourceType });

      const response = await reprocess(org, document.id);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'INVALID_TRANSITION' });
      const [row] = await sharedDb().select().from(documents).where(eq(documents.id, document.id));
      expect(row).toMatchObject({ status, revision: 0 });
    },
  );

  it('SEG-02 owner and admin reprocess, an agent gets FORBIDDEN', async () => {
    const first = await insertDocument(owner.organizationId, { status: 'failed' });
    const second = await insertDocument(owner.organizationId, { status: 'failed' });
    const third = await insertDocument(owner.organizationId, { status: 'failed' });

    expect((await reprocess(owner, first.id)).status).toBe(202);
    expect((await reprocess(admin, second.id)).status).toBe(202);
    const forbidden = await reprocess(agent, third.id);

    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('RN-01 reprocessing a document id from another organization answers NOT_FOUND', async () => {
    const other = await createAccount();
    const document = await insertDocument(other.organizationId, { status: 'failed' });

    const response = await reprocess(owner, document.id, other.organizationId);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });
});
