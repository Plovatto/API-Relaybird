import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { DOCUMENT_INGEST_JOB, FAQ_LIMITS } from '../../../src/config/documents.js';
import { PLAN_LIMITS } from '../../../src/config/plans.js';
import {
  chunks,
  documents,
  faqEntries,
  jobs,
  kbVersions,
  memberships,
  type Role,
} from '../../../src/database/schema/index.js';
import { faqChunkContent } from '../../../src/modules/faq/faq.model.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { buildChunk, buildDocument, buildFaqEntry } from '../../helpers/knowledge-rows.js';
import { createRealtimeSpy, queuedEvent } from '../../helpers/realtime-spy.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface Account {
  cookie: string;
  organizationId: string;
}

interface FaqItem {
  id: string;
  question: string;
  answer: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

interface FaqPage {
  items: FaqItem[];
  nextCursor: string | null;
}

interface ErrorShape {
  code: string;
  details?: { resource: string; limit: number; used: number };
}

let app: TestApp;
const spy = createRealtimeSpy();

const faqUrl = (orgId: string, suffix = '') => `/api/orgs/${orgId}/faq${suffix}`;

const list = (account: Account, query = '', orgId = account.organizationId) =>
  request(app)
    .get(`${faqUrl(orgId)}${query}`)
    .set('Cookie', account.cookie);

const create = (account: Account, body: object, orgId = account.organizationId) =>
  request(app)
    .post(faqUrl(orgId))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const edit = (account: Account, id: string, body: object, orgId = account.organizationId) =>
  request(app)
    .patch(faqUrl(orgId, `/${id}`))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const remove = (account: Account, id: string, orgId = account.organizationId) =>
  request(app)
    .delete(faqUrl(orgId, `/${id}`))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie);

const createAccount = async (organizationId?: string, role?: Role): Promise<Account> => {
  const created = await signUp(app);
  if (organizationId !== undefined && role !== undefined) {
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(organizationId, created.body.user.id, role));
  }
  return { cookie: created.cookie, organizationId: organizationId ?? created.body.organization.id };
};

const faqDocumentsOf = async (organizationId: string) =>
  (
    await sharedDb().select().from(documents).where(eq(documents.organizationId, organizationId))
  ).filter((document) => document.sourceType === 'faq');

const ingestJobsFor = async (documentId: string) =>
  (await sharedDb().select().from(jobs)).filter(
    (job) => job.type === DOCUMENT_INGEST_JOB.type && job.payload['documentId'] === documentId,
  );

const kbVersionOf = async (organizationId: string): Promise<number | undefined> => {
  const [row] = await sharedDb()
    .select()
    .from(kbVersions)
    .where(eq(kbVersions.organizationId, organizationId));
  return row?.version;
};

const asItem = (response: request.Response) => response.body as FaqItem;

const asPage = (response: request.Response) => response.body as FaqPage;

beforeAll(() => {
  app = buildTestApp({ realtime: spy.realtime });
});

describe('manual FAQ', () => {
  it('RF-DOC-04 creates, edits and deletes FAQ pairs', async () => {
    const owner = await createAccount();

    const created = await create(owner, {
      question: '  How long is delivery?  ',
      answer: 'Three business days.',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      question: 'How long is delivery?',
      answer: 'Three business days.',
      position: 1,
    });
    const id = asItem(created).id;

    const edited = await edit(owner, id, { answer: 'Two business days.' });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      id,
      question: 'How long is delivery?',
      answer: 'Two business days.',
    });

    const listed = asPage(await list(owner));
    expect(listed.items.map((item) => item.answer)).toEqual(['Two business days.']);

    const deleted = await remove(owner, id);
    expect(deleted.status).toBe(204);
    expect(asPage(await list(owner)).items).toEqual([]);
  });

  it('RF-DOC-04 the first pair creates one faq document and later pairs reuse it', async () => {
    const owner = await createAccount();

    const first = await create(owner, { question: 'Q1', answer: 'A1' });
    const second = await create(owner, { question: 'Q2', answer: 'A2' });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const faqDocuments = await faqDocumentsOf(owner.organizationId);
    expect(faqDocuments).toHaveLength(1);
    expect(faqDocuments[0]).toMatchObject({ title: 'FAQ', status: 'queued', revision: 2 });
    const entries = await sharedDb()
      .select()
      .from(faqEntries)
      .where(eq(faqEntries.organizationId, owner.organizationId));
    expect(entries.map((entry) => entry.documentId)).toEqual([
      faqDocuments[0]?.id,
      faqDocuments[0]?.id,
    ]);
  });

  it('RF-DOC-04 each create, edit and delete publishes one queued status for the faq document', async () => {
    const owner = await createAccount();
    const other = await createAccount();

    const created = await create(owner, { question: 'Q1', answer: 'A1' });
    const documentId = (await faqDocumentsOf(owner.organizationId))[0]?.id ?? '';
    const expected = queuedEvent(owner.organizationId, documentId);
    expect(spy.publishedTo(owner.organizationId)).toEqual([expected]);

    await edit(owner, asItem(created).id, { answer: 'A2' });
    expect(spy.publishedTo(owner.organizationId)).toEqual([expected, expected]);

    await remove(owner, asItem(created).id);
    expect(spy.publishedTo(owner.organizationId)).toEqual([expected, expected, expected]);
    expect(spy.publishedTo(other.organizationId)).toEqual([]);
  });

  it('RF-DOC-04 publishes nothing when a FAQ change is refused', async () => {
    const owner = await createAccount();
    const other = await createAccount();
    const foreign = asItem(await create(other, { question: 'Q', answer: 'A' }));

    const invalid = await create(owner, { question: '', answer: 'A' });
    const edited = await edit(owner, foreign.id, { answer: 'Hijacked' });
    const deleted = await remove(owner, foreign.id);

    expect(invalid.status).toBe(400);
    expect(edited.status).toBe(404);
    expect(deleted.status).toBe(404);
    expect(spy.publishedTo(owner.organizationId)).toEqual([]);
  });

  it('RF-DOC-04 lists pairs in position order with a cursor', async () => {
    const owner = await createAccount();
    for (const label of ['A', 'B', 'C']) {
      await create(owner, { question: `Q${label}`, answer: `A${label}` });
    }

    const firstPage = asPage(await list(owner, '?limit=2'));
    const secondPage = asPage(await list(owner, `?limit=2&cursor=${firstPage.nextCursor ?? ''}`));

    expect(firstPage.items.map((item) => item.question)).toEqual(['QA', 'QB']);
    expect(firstPage.nextCursor).not.toBeNull();
    expect(secondPage.items.map((item) => item.question)).toEqual(['QC']);
    expect(secondPage.nextCursor).toBeNull();
  });

  it('RF-DOC-04 every change bumps the revision and queues one ingestion job for it', async () => {
    const owner = await createAccount();

    const created = await create(owner, { question: 'Q', answer: 'A' });
    const documentId = (await faqDocumentsOf(owner.organizationId))[0]?.id ?? '';
    await edit(owner, asItem(created).id, { question: 'Q2' });
    await remove(owner, asItem(created).id);

    const revisions = (await ingestJobsFor(documentId)).map((job) => job.payload['revision']);
    expect(revisions.sort()).toEqual([1, 2, 3]);
    expect((await faqDocumentsOf(owner.organizationId))[0]).toMatchObject({
      revision: 3,
      status: 'queued',
    });
  });

  it('RN-07 the first pair is refused when the document limit is reached', async () => {
    const owner = await createAccount();
    for (let index = 0; index < PLAN_LIMITS.free.documents; index += 1) {
      await sharedDb()
        .insert(documents)
        .values(buildDocument(owner.organizationId, { sizeBytes: 10 }));
    }

    const response = await create(owner, { question: 'Q', answer: 'A' });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'documents', limit: PLAN_LIMITS.free.documents },
    });
    expect(await faqDocumentsOf(owner.organizationId)).toEqual([]);
  });

  it('RF-DOC-04 deleting a pair removes its chunk at once and bumps the knowledge base version', async () => {
    const owner = await createAccount();
    const created = await create(owner, { question: 'Delete me', answer: 'Gone' });
    await create(owner, { question: 'Keep me', answer: 'Stays' });
    const document = (await faqDocumentsOf(owner.organizationId))[0];
    const documentId = document?.id ?? '';
    await sharedDb()
      .update(documents)
      .set({ version: 1, status: 'ready', chunkCount: 2 })
      .where(eq(documents.id, documentId));
    await sharedDb()
      .insert(chunks)
      .values([
        buildChunk(owner.organizationId, documentId, {
          position: 0,
          content: faqChunkContent({ question: 'Delete me', answer: 'Gone' }),
        }),
        buildChunk(owner.organizationId, documentId, {
          position: 1,
          content: faqChunkContent({ question: 'Keep me', answer: 'Stays' }),
        }),
      ]);
    const before = await kbVersionOf(owner.organizationId);

    const response = await remove(owner, asItem(created).id);

    expect(response.status).toBe(204);
    const remaining = await sharedDb()
      .select()
      .from(chunks)
      .where(eq(chunks.documentId, documentId));
    expect(remaining.map((chunk) => chunk.content)).toEqual(['Q: Keep me\nA: Stays']);
    const [after] = await sharedDb().select().from(documents).where(eq(documents.id, documentId));
    expect(after?.chunkCount).toBe(1);
    expect(await kbVersionOf(owner.organizationId)).toBe((before ?? 0) + 1);
  });

  it('RF-DOC-04 deleting the last pair keeps the document with 0 chunks', async () => {
    const owner = await createAccount();
    const created = await create(owner, { question: 'Only', answer: 'One' });
    const documentId = (await faqDocumentsOf(owner.organizationId))[0]?.id ?? '';
    await sharedDb()
      .update(documents)
      .set({ version: 1, status: 'ready', chunkCount: 1 })
      .where(eq(documents.id, documentId));
    await sharedDb()
      .insert(chunks)
      .values(
        buildChunk(owner.organizationId, documentId, {
          content: faqChunkContent({ question: 'Only', answer: 'One' }),
        }),
      );

    await remove(owner, asItem(created).id);

    const faqDocuments = await faqDocumentsOf(owner.organizationId);
    expect(faqDocuments).toHaveLength(1);
    expect(faqDocuments[0]).toMatchObject({ chunkCount: 0 });
    expect(await sharedDb().select().from(chunks).where(eq(chunks.documentId, documentId))).toEqual(
      [],
    );
  });

  it('RF-DOC-04 PLAN_LIMIT_REACHED on the 1,001st pair names faqEntries', async () => {
    const owner = await createAccount();
    const document = buildDocument(owner.organizationId, {
      sourceType: 'faq',
      contentHash: null,
      title: 'FAQ',
    });
    await sharedDb().insert(documents).values(document);
    await sharedDb()
      .insert(faqEntries)
      .values(
        Array.from({ length: FAQ_LIMITS.maxEntries }, (_, index) =>
          buildFaqEntry(owner.organizationId, document.id, { position: index + 1 }),
        ),
      );

    const response = await create(owner, { question: 'One too many', answer: 'No' });

    expect(response.status).toBe(422);
    expect(response.body as ErrorShape).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: {
        resource: 'faqEntries',
        limit: FAQ_LIMITS.maxEntries,
        used: FAQ_LIMITS.maxEntries,
      },
    });
  });

  it('RF-DOC-04 a question of 301 characters or an answer of 3,001 is VALIDATION_FAILED', async () => {
    const owner = await createAccount();

    const longQuestion = await create(owner, {
      question: 'q'.repeat(FAQ_LIMITS.questionMaxLength + 1),
      answer: 'A',
    });
    const longAnswer = await create(owner, {
      question: 'Q',
      answer: 'a'.repeat(FAQ_LIMITS.answerMaxLength + 1),
    });
    const blank = await create(owner, { question: '   ', answer: 'A' });
    const exact = await create(owner, {
      question: 'q'.repeat(FAQ_LIMITS.questionMaxLength),
      answer: 'a'.repeat(FAQ_LIMITS.answerMaxLength),
    });

    for (const response of [longQuestion, longAnswer, blank]) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(exact.status).toBe(201);
  });

  it('RF-DOC-04 an edit needs at least one field', async () => {
    const owner = await createAccount();
    const created = await create(owner, { question: 'Q', answer: 'A' });

    const response = await edit(owner, asItem(created).id, {});

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-02 an agent lists pairs but gets FORBIDDEN on create, edit and delete', async () => {
    const owner = await createAccount();
    const admin = await createAccount(owner.organizationId, 'admin');
    const agent = await createAccount(owner.organizationId, 'agent');
    const created = await create(owner, { question: 'Q', answer: 'A' });
    const id = asItem(created).id;

    expect((await list(agent)).status).toBe(200);
    expect((await create(agent, { question: 'Q', answer: 'A' })).status).toBe(403);
    expect((await edit(agent, id, { answer: 'B' })).status).toBe(403);
    expect((await remove(agent, id)).status).toBe(403);
    expect((await create(admin, { question: 'Q2', answer: 'A2' })).status).toBe(201);
    expect((await edit(admin, id, { answer: 'B' })).status).toBe(200);
    expect((await remove(admin, id)).status).toBe(204);
  });

  it('RN-01 a pair id from another organization answers NOT_FOUND', async () => {
    const owner = await createAccount();
    const other = await createAccount();
    const created = await create(other, { question: 'Q', answer: 'A' });
    const id = asItem(created).id;

    const edited = await edit(owner, id, { answer: 'Hijacked' });
    const deleted = await remove(owner, id);

    expect(edited.status).toBe(404);
    expect(edited.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(deleted.status).toBe(404);
    expect(asPage(await list(other)).items.map((item) => item.answer)).toEqual(['A']);
  });
});
