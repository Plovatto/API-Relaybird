import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { beforeAll, describe, expect, it } from 'vitest';
import { PLAN_LIMITS } from '../../../src/config/plans.js';
import {
  chunks,
  citations,
  conversations,
  documents,
  kbVersions,
  messages,
  memberships,
  users,
  visitors,
  type NewDocument,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership, buildUser } from '../../helpers/identity-rows.js';
import { buildChunk, buildDocument } from '../../helpers/knowledge-rows.js';
import {
  buildCitation,
  buildConversation,
  buildMessage,
  buildVisitor,
} from '../../helpers/widget-rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface Account {
  cookie: string;
  organizationId: string;
  userId: string;
}

interface DocumentItem {
  id: string;
  title: string;
  sourceType: string;
  sourceUrl: string | null;
  sizeBytes: number;
  status: string;
  progress: number;
  errorCode: string | null;
  chunkCount: number;
  citationCount: number;
  isActive: boolean;
  version: number;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
}

interface DocumentPage {
  items: DocumentItem[];
  nextCursor: string | null;
}

interface ChunkPage {
  items: { id: string; position: number; content: string; tokenCount: number }[];
  nextCursor: string | null;
}

interface Usage {
  documents: { used: number; limit: number };
  storageBytes: { used: number; limit: number };
  chunks: { used: number; limit: number };
}

const BASE = new Date('2026-06-01T10:00:00.000Z');

const at = (seconds: number): Date => new Date(BASE.getTime() + seconds * 1000);

let app: TestApp;
let owner: Account;
let admin: Account;
let agent: Account;

const documentsUrl = (orgId: string, suffix = '') => `/api/orgs/${orgId}/documents${suffix}`;

const get = (account: Account, suffix = '', orgId = account.organizationId) =>
  request(app).get(documentsUrl(orgId, suffix)).set('Cookie', account.cookie);

const patch = (account: Account, id: string, body: object, orgId = account.organizationId) =>
  request(app)
    .patch(documentsUrl(orgId, `/${id}`))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const asPage = (response: request.Response) => response.body as DocumentPage;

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

const insertAnswerMessages = async (organizationId: string, count: number): Promise<string[]> => {
  const visitor = buildVisitor(organizationId);
  await sharedDb().insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id);
  await sharedDb().insert(conversations).values(conversation);
  const rows = Array.from({ length: count }, () =>
    buildMessage(organizationId, conversation.id, { authorType: 'ai' }),
  );
  await sharedDb().insert(messages).values(rows);
  return rows.map((row) => row.id);
};

const insertCitation = async (
  organizationId: string,
  messageId: string,
  documentId: string | null,
): Promise<void> => {
  await sharedDb()
    .insert(citations)
    .values(buildCitation(organizationId, messageId, { documentId }));
};

const kbVersionOf = async (organizationId: string): Promise<number | undefined> => {
  const [row] = await sharedDb()
    .select()
    .from(kbVersions)
    .where(eq(kbVersions.organizationId, organizationId));
  return row?.version;
};

beforeAll(async () => {
  app = buildTestApp();
  owner = await createAccount();
  admin = await createAccount(owner.organizationId, 'admin');
  agent = await createAccount(owner.organizationId, 'agent');
});

describe('document listing', () => {
  it('RF-DOC-13 lists documents with title, type, size, status, chunk count, date and uploader', async () => {
    const org = await createAccount();
    await insertDocument(org.organizationId, {
      title: 'Return policy',
      sourceType: 'pdf',
      sizeBytes: 2048,
      status: 'ready',
      progress: 100,
      chunkCount: 4,
      version: 1,
      revision: 1,
      createdBy: org.userId,
      createdAt: at(0),
    });
    await insertDocument(org.organizationId, {
      title: 'Broken page',
      sourceType: 'url',
      sourceUrl: 'https://example.com/faq',
      status: 'failed',
      errorCode: 'URL_UNREACHABLE',
      createdAt: at(1),
    });

    const response = await get(org);

    expect(response.status).toBe(200);
    const page = asPage(response);
    expect(page.nextCursor).toBeNull();
    expect(page.items.map((item) => item.title)).toEqual(['Broken page', 'Return policy']);
    expect(page.items[0]).toMatchObject({
      sourceType: 'url',
      sourceUrl: 'https://example.com/faq',
      status: 'failed',
      errorCode: 'URL_UNREACHABLE',
      isActive: true,
      createdBy: null,
    });
    expect(page.items[1]).toMatchObject({
      title: 'Return policy',
      sourceType: 'pdf',
      sizeBytes: 2048,
      status: 'ready',
      progress: 100,
      errorCode: null,
      chunkCount: 4,
      version: 1,
      createdAt: at(0).toISOString(),
      createdBy: { id: org.userId, name: 'Ana Souza' },
    });
    expect(page.items[1]).not.toHaveProperty('storageKey');
    expect(page.items[1]).not.toHaveProperty('contentHash');
  });

  it('RF-DOC-13 searches by title', async () => {
    const org = await createAccount();
    await insertDocument(org.organizationId, { title: 'Delivery policy' });
    await insertDocument(org.organizationId, { title: 'Refund rules' });

    const response = await get(org, '?q=DELIVERY');

    expect(asPage(response).items.map((item) => item.title)).toEqual(['Delivery policy']);
  });

  it('RF-DOC-13 treats % and _ in the search literally', async () => {
    const org = await createAccount();
    await insertDocument(org.organizationId, { title: '100% sure' });
    await insertDocument(org.organizationId, { title: '1000 sure' });
    await insertDocument(org.organizationId, { title: 'a_b' });
    await insertDocument(org.organizationId, { title: 'axb' });
    await insertDocument(org.organizationId, { title: 'back\\slash' });

    const percent = await get(org, `?q=${encodeURIComponent('0% s')}`);
    const underscore = await get(org, `?q=${encodeURIComponent('a_b')}`);
    const backslash = await get(org, `?q=${encodeURIComponent('\\')}`);
    const wildcard = await get(org, `?q=${encodeURIComponent('%')}`);

    expect(asPage(percent).items.map((item) => item.title)).toEqual(['100% sure']);
    expect(asPage(underscore).items.map((item) => item.title)).toEqual(['a_b']);
    expect(asPage(backslash).items.map((item) => item.title)).toEqual(['back\\slash']);
    expect(asPage(wildcard).items.map((item) => item.title)).toEqual(['100% sure']);
  });

  it('RF-DOC-13 rejects a search longer than 100 characters', async () => {
    const response = await get(owner, `?q=${'a'.repeat(101)}`);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-DOC-13 pagination returns every document once in created_at desc order', async () => {
    const org = await createAccount();
    const created = await Promise.all(
      Array.from({ length: 7 }, (_, index) =>
        insertDocument(org.organizationId, {
          title: `Document ${String(index)}`,
          createdAt: at(index % 3 === 0 ? 0 : index),
        }),
      ),
    );

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
      const query: string = cursor === null ? '?limit=3' : `?limit=3&cursor=${cursor}`;
      const page = asPage(await get(org, query));
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      if (cursor === null) break;
    }

    expect(seen).toHaveLength(7);
    expect(new Set(seen)).toEqual(new Set(created.map((document) => document.id)));
    const dates = (await get(org, '?limit=100')).body as DocumentPage;
    const times = dates.items.map((item) => Date.parse(item.createdAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it('RF-DOC-13 a deleted uploader shows createdBy null', async () => {
    const org = await createAccount();
    const uploader = buildUser();
    await sharedDb().insert(users).values(uploader);
    await insertDocument(org.organizationId, { createdBy: uploader.id });
    await sharedDb().delete(users).where(eq(users.id, uploader.id));

    const response = await get(org);

    expect(asPage(response).items[0]).toMatchObject({ createdBy: null });
  });

  it('RF-DOC-13 an anonymized uploader shows createdBy null', async () => {
    const org = await createAccount();
    const uploader = buildUser({ deletedAt: BASE });
    await sharedDb().insert(users).values(uploader);
    await insertDocument(org.organizationId, { createdBy: uploader.id });

    const response = await get(org);

    expect(asPage(response).items[0]).toMatchObject({ createdBy: null });
  });

  it('RN-01 never lists documents of another organization', async () => {
    const org = await createAccount();
    const other = await createAccount();
    await insertDocument(other.organizationId, { title: 'Secret' });

    const response = await get(org);

    expect(asPage(response).items).toEqual([]);
  });
});

describe('document citation counts', () => {
  it('RF-DOC-13 citationCount counts citations of the document', async () => {
    const org = await createAccount();
    const cited = await insertDocument(org.organizationId, { title: 'Cited', createdAt: at(0) });
    const unused = await insertDocument(org.organizationId, { title: 'Unused', createdAt: at(1) });
    const [first, second] = await insertAnswerMessages(org.organizationId, 2);
    await insertCitation(org.organizationId, first ?? '', cited.id);
    await insertCitation(org.organizationId, second ?? '', cited.id);

    const list = asPage(await get(org));
    const detail = await get(org, `/${cited.id}`);

    expect(list.items.find((item) => item.id === unused.id)).toMatchObject({ citationCount: 0 });
    expect(list.items.find((item) => item.id === cited.id)).toMatchObject({ citationCount: 2 });
    expect(detail.body).toMatchObject({ id: cited.id, citationCount: 2 });
  });

  it('RF-DOC-13 a citation whose document was deleted does not break the list', async () => {
    const org = await createAccount();
    const removed = await insertDocument(org.organizationId, { title: 'Removed' });
    const kept = await insertDocument(org.organizationId, { title: 'Kept' });
    const [message] = await insertAnswerMessages(org.organizationId, 1);
    await insertCitation(org.organizationId, message ?? '', removed.id);
    await insertCitation(org.organizationId, message ?? '', kept.id);
    await sharedDb().delete(documents).where(eq(documents.id, removed.id));

    const response = await get(org);

    expect(response.status).toBe(200);
    const page = asPage(response);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ id: kept.id, citationCount: 1 });
  });

  it('RN-01 citations of another organization are never counted', async () => {
    const org = await createAccount();
    const other = await createAccount();
    const document = await insertDocument(org.organizationId);
    const [message] = await insertAnswerMessages(other.organizationId, 1);
    await insertCitation(other.organizationId, message ?? '', document.id);

    const list = asPage(await get(org));
    const detail = await get(org, `/${document.id}`);

    expect(list.items[0]).toMatchObject({ id: document.id, citationCount: 0 });
    expect(detail.body).toMatchObject({ citationCount: 0 });
  });
});

describe('document detail and chunks', () => {
  it('RF-DOC-13 returns one document', async () => {
    const document = await insertDocument(owner.organizationId, { title: 'Terms' });

    const response = await get(owner, `/${document.id}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: document.id, title: 'Terms' });
  });

  it('RF-DOC-13 the chunks route lists extracted chunks in order without embeddings', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, {
      status: 'ready',
      version: 2,
      revision: 2,
      chunkCount: 3,
    });
    await sharedDb()
      .insert(chunks)
      .values([
        buildChunk(org.organizationId, document.id, {
          position: 2,
          content: 'third',
          tokenCount: 3,
          documentVersion: 2,
        }),
        buildChunk(org.organizationId, document.id, {
          position: 0,
          content: 'first',
          tokenCount: 1,
          documentVersion: 2,
        }),
        buildChunk(org.organizationId, document.id, {
          position: 1,
          content: 'second',
          tokenCount: 2,
          documentVersion: 2,
        }),
        buildChunk(org.organizationId, document.id, {
          position: 5,
          content: 'stale version',
          documentVersion: 1,
        }),
      ]);

    const response = await get(org, `/${document.id}/chunks`);

    expect(response.status).toBe(200);
    const page = response.body as ChunkPage;
    const rows = page.items.map((item) => [item.position, item.content, item.tokenCount]);
    expect(rows).toEqual([
      [0, 'first', 1],
      [1, 'second', 2],
      [2, 'third', 3],
    ]);
    expect(page.nextCursor).toBeNull();
    for (const item of page.items) {
      expect(item).not.toHaveProperty('embedding');
    }
  });

  it('RF-DOC-13 the chunks route paginates by position', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { version: 1 });
    await sharedDb()
      .insert(chunks)
      .values(
        Array.from({ length: 5 }, (_, position) =>
          buildChunk(org.organizationId, document.id, {
            position,
            content: `chunk ${String(position)}`,
          }),
        ),
      );

    const first = (await get(org, `/${document.id}/chunks?limit=2`)).body as ChunkPage;
    const second = (
      await get(org, `/${document.id}/chunks?limit=2&cursor=${first.nextCursor ?? ''}`)
    ).body as ChunkPage;
    const third = (
      await get(org, `/${document.id}/chunks?limit=2&cursor=${second.nextCursor ?? ''}`)
    ).body as ChunkPage;

    expect(first.items.map((item) => item.position)).toEqual([0, 1]);
    expect(second.items.map((item) => item.position)).toEqual([2, 3]);
    expect(third.items.map((item) => item.position)).toEqual([4]);
    expect(third.nextCursor).toBeNull();
  });

  it('RF-DOC-13 a malformed chunk cursor is rejected', async () => {
    const document = await insertDocument(owner.organizationId);

    const response = await get(owner, `/${document.id}/chunks?cursor=@@@`);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('document usage', () => {
  it('RF-DOC-14 usage reports used and limit for documents, storage and chunks', async () => {
    const org = await createAccount();
    await insertDocument(org.organizationId, { sizeBytes: 1000, chunkCount: 4 });
    await insertDocument(org.organizationId, { sizeBytes: 500, chunkCount: 6, isActive: false });

    const empty = await get(await createAccount(), '/usage');
    const response = await get(org, '/usage');

    expect(empty.body).toEqual({
      documents: { used: 0, limit: 5 },
      storageBytes: { used: 0, limit: 50 * 1024 * 1024 },
      chunks: { used: 0, limit: 2000 },
    });
    expect(response.status).toBe(200);
    expect(response.body as Usage).toEqual({
      documents: { used: 2, limit: PLAN_LIMITS.free.documents },
      storageBytes: { used: 1500, limit: PLAN_LIMITS.free.storageBytes },
      chunks: { used: 10, limit: PLAN_LIMITS.free.chunks },
    });
  });
});

describe('document update', () => {
  it('RF-DOC-11 deactivating a document keeps it and bumps the knowledge base version', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { version: 1 });
    await sharedDb().insert(chunks).values(buildChunk(org.organizationId, document.id));

    const response = await patch(org, document.id, { isActive: false });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: document.id, isActive: false });
    expect(await kbVersionOf(org.organizationId)).toBe(1);
    const kept = await sharedDb().select().from(chunks).where(eq(chunks.documentId, document.id));
    expect(kept).toHaveLength(1);

    const reactivated = await patch(org, document.id, { isActive: true });
    expect(reactivated.body).toMatchObject({ isActive: true });
    expect(await kbVersionOf(org.organizationId)).toBe(2);
  });

  it('RF-DOC-11 setting the same activation does not bump the knowledge base version', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId);

    await patch(org, document.id, { isActive: true });

    expect(await kbVersionOf(org.organizationId)).toBeUndefined();
  });

  it('RF-DOC-13 renaming keeps the knowledge base version', async () => {
    const org = await createAccount();
    const document = await insertDocument(org.organizationId, { title: 'Old title' });

    const response = await patch(org, document.id, { title: '  New title  ' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ title: 'New title', isActive: true });
    expect(await kbVersionOf(org.organizationId)).toBeUndefined();
    const [row] = await sharedDb().select().from(documents).where(eq(documents.id, document.id));
    expect(row?.title).toBe('New title');
  });

  it('RF-DOC-13 rejects an empty title, a 201-character title and an empty body', async () => {
    const document = await insertDocument(owner.organizationId);

    for (const body of [{ title: '' }, { title: '   ' }, { title: 'a'.repeat(201) }, {}]) {
      const response = await patch(owner, document.id, body);

      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });

  it('RF-DOC-13 accepts a 200-character title', async () => {
    const document = await insertDocument(owner.organizationId);

    const response = await patch(owner, document.id, { title: 'a'.repeat(200) });

    expect(response.status).toBe(200);
  });
});

describe('document permissions and isolation', () => {
  it('SEG-02 owner, admin and agent read the knowledge base', async () => {
    const document = await insertDocument(owner.organizationId);

    for (const member of [owner, admin, agent]) {
      expect((await get(member)).status).toBe(200);
      expect((await get(member, '/usage')).status).toBe(200);
      expect((await get(member, `/${document.id}`)).status).toBe(200);
      expect((await get(member, `/${document.id}/chunks`)).status).toBe(200);
    }
  });

  it('SEG-02 owner and admin update, an agent lists and reads documents but gets FORBIDDEN on PATCH', async () => {
    const document = await insertDocument(owner.organizationId);

    expect((await patch(owner, document.id, { title: 'By owner' })).status).toBe(200);
    expect((await patch(admin, document.id, { title: 'By admin' })).status).toBe(200);
    const forbidden = await patch(agent, document.id, { title: 'By agent' });

    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toMatchObject({ code: 'FORBIDDEN' });
    expect((await get(agent, `/${document.id}`)).body).toMatchObject({ title: 'By admin' });
  });

  it('RN-01 a document id from another organization answers NOT_FOUND on detail, chunks and PATCH', async () => {
    const org = await createAccount();
    const foreign = await insertDocument((await createAccount()).organizationId);

    for (const response of [
      await get(org, `/${foreign.id}`),
      await get(org, `/${foreign.id}/chunks`),
      await patch(org, foreign.id, { title: 'Hijacked' }),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    }
    const [row] = await sharedDb().select().from(documents).where(eq(documents.id, foreign.id));
    expect(row?.title).toBe('Delivery policy');
  });

  it('RN-01 an unknown document id and a malformed id answer NOT_FOUND', async () => {
    for (const id of [uuidv7(), 'not-a-uuid']) {
      expect((await get(owner, `/${id}`)).status).toBe(404);
      expect((await get(owner, `/${id}/chunks`)).status).toBe(404);
      expect((await patch(owner, id, { title: 'Nope' })).status).toBe(404);
    }
  });

  it('SEG-01 a user outside the organization gets NOT_FOUND', async () => {
    const outsider = await createAccount();

    const response = await get(outsider, '', owner.organizationId);

    expect(response.status).toBe(404);
  });

  it('SEG-02 answers 401 without a session', async () => {
    const response = await request(app).get(documentsUrl(owner.organizationId));

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('SEG-05 PATCH without an Origin header is rejected', async () => {
    const document = await insertDocument(owner.organizationId);

    const response = await request(app)
      .patch(documentsUrl(owner.organizationId, `/${document.id}`))
      .set('Cookie', owner.cookie)
      .send({ title: 'No origin' });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });
});
