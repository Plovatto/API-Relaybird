import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { FAQ_CSV_LIMITS, UPLOAD_RATE_LIMIT } from '../../../src/config/documents.js';
import { PLAN_LIMITS } from '../../../src/config/plans.js';
import {
  auditEvents,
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
import { buildDocument } from '../../helpers/knowledge-rows.js';
import { createRealtimeSpy, queuedEvent } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import { faqCsvFixture, type UploadFixture } from '../../helpers/upload-files.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface Account {
  cookie: string;
  organizationId: string;
  userId: string;
}

interface ImportedDocument {
  id: string;
  title: string;
  sourceType: string;
  status: string;
  sizeBytes: number;
}

interface RowError {
  row: number;
  column: string;
  reason: string;
}

interface ValidationBody {
  code: string;
  details: { rows: RowError[]; errorCount: number };
}

let app: TestApp;
let storage: MemoryStorage;
let spy: ReturnType<typeof createRealtimeSpy>;

const importUrl = (orgId: string) => `/api/orgs/${orgId}/documents/faq-csv`;

const csvOf = (text: string, fileName = 'faq.csv'): UploadFixture => ({
  content: Buffer.from(text),
  fileName,
});

const importCsv = (account: Account, fixture: UploadFixture, orgId = account.organizationId) =>
  request(app)
    .post(importUrl(orgId))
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
): Promise<void> => {
  await sharedDb().insert(documents).values(buildDocument(organizationId, overrides));
};

const documentsOf = (organizationId: string) =>
  sharedDb().select().from(documents).where(eq(documents.organizationId, organizationId));

const asDocument = (response: request.Response) => response.body as ImportedDocument;

const asValidation = (response: request.Response) => response.body as ValidationBody;

beforeEach(() => {
  storage = new MemoryStorage();
  spy = createRealtimeSpy();
  app = buildTestApp({ storage, realtime: spy.realtime });
});

describe('FAQ CSV import', () => {
  it('RF-DOC-03 imports a FAQ CSV and queues it', async () => {
    const owner = await createAccount();
    const fixture = faqCsvFixture('Shipping FAQ.csv');

    const response = await importCsv(owner, fixture);

    expect(response.status).toBe(202);
    const body = asDocument(response);
    expect(body).toMatchObject({
      title: 'Shipping FAQ.csv',
      sourceType: 'csv',
      status: 'queued',
      sizeBytes: fixture.content.byteLength,
    });
    const key = `orgs/${owner.organizationId}/documents/${body.id}`;
    expect(storage.keys()).toEqual([key]);
    expect(await storage.get(key)).toEqual(fixture.content);
    const row = only(await documentsOf(owner.organizationId));
    expect(row).toMatchObject({ id: body.id, sourceType: 'csv', revision: 1 });
    const queued = (await sharedDb().select().from(jobs)).filter(
      (job) => job.type === 'document.ingest' && job.payload['documentId'] === body.id,
    );
    expect(only(queued)).toMatchObject({
      status: 'queued',
      payload: { documentId: body.id, revision: 1 },
    });
  });

  it('RF-DOC-03 a missing answer column answers VALIDATION_FAILED with details.rows', async () => {
    const owner = await createAccount();

    const response = await importCsv(owner, csvOf('question,notes\nWhat time?,Nine\n'));

    expect(response.status).toBe(400);
    expect(asValidation(response)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { rows: [{ row: 1, column: 'answer', reason: 'missing_column' }] },
    });
    expect(storage.keys()).toEqual([]);
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });

  it('RF-DOC-03 row errors report the row number and the column', async () => {
    const owner = await createAccount();
    const tooLong = 'a'.repeat(301);

    const response = await importCsv(
      owner,
      csvOf(`Question,Answer\nWhat time?,Nine\n${tooLong},Fine\nWhere?,\n`),
    );

    expect(response.status).toBe(400);
    const body = asValidation(response);
    expect(body.details.rows).toEqual([
      { row: 3, column: 'question', reason: 'too_long' },
      { row: 4, column: 'answer', reason: 'empty' },
    ]);
    expect(body.details.errorCount).toBe(2);
  });

  it('RF-DOC-03 reports at most 20 row errors and keeps the total', async () => {
    const owner = await createAccount();
    const rows = Array.from({ length: 25 }, (_, index) => `Question ${String(index)},`);

    const response = await importCsv(owner, csvOf(['question,answer', ...rows].join('\n')));

    expect(response.status).toBe(400);
    const body = asValidation(response);
    expect(body.details.rows).toHaveLength(FAQ_CSV_LIMITS.maxReportedRows);
    expect(body.details.errorCount).toBe(25);
  });

  it('RF-DOC-03 1,001 data rows answer VALIDATION_FAILED and 1,000 are accepted', async () => {
    const owner = await createAccount();

    const over = await importCsv(owner, faqCsvFixture('over.csv', FAQ_CSV_LIMITS.maxRows + 1));
    const exact = await importCsv(owner, faqCsvFixture('exact.csv', FAQ_CSV_LIMITS.maxRows));

    expect(over.status).toBe(400);
    expect(asValidation(over)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { rows: [{ row: 1, column: 'file', reason: 'too_many_rows' }] },
    });
    expect(exact.status).toBe(202);
  });

  it('RF-DOC-03 a file over 1 MB answers DOCUMENT_TOO_LARGE and nothing is stored', async () => {
    const owner = await createAccount();
    const header = 'question,answer\n';
    const content = Buffer.concat([
      Buffer.from(header),
      Buffer.alloc(FAQ_CSV_LIMITS.maxBytes, 0x61),
    ]);

    const response = await importCsv(owner, { content, fileName: 'big.csv' });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'DOCUMENT_TOO_LARGE',
      details: { limitBytes: FAQ_CSV_LIMITS.maxBytes },
    });
    expect(storage.keys()).toEqual([]);
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });

  it('SEG-13 non-UTF-8 or binary bytes answer FILE_TYPE_NOT_ALLOWED', async () => {
    const owner = await createAccount();

    const invalidUtf8 = await importCsv(owner, {
      content: Buffer.from([0x71, 0x2c, 0x61, 0x0a, 0xff, 0xfe, 0x2c, 0xc3, 0x28]),
      fileName: 'latin.csv',
    });
    const withNull = await importCsv(owner, {
      content: Buffer.from([0x71, 0x75, 0x65, 0x73, 0x74, 0x00, 0x2c, 0x61]),
      fileName: 'binary.csv',
    });
    const pdf = await importCsv(owner, {
      content: Buffer.from('%PDF-1.4\nquestion,answer\n'),
      fileName: 'renamed.csv',
    });

    for (const response of [invalidUtf8, withNull, pdf]) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
    }
    expect(storage.keys()).toEqual([]);
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });

  it('RF-DOC-05 importing the same CSV again answers DOCUMENT_DUPLICATE with the existing id', async () => {
    const owner = await createAccount();
    const fixture = faqCsvFixture();
    const first = await importCsv(owner, fixture);

    const again = await importCsv(owner, { ...fixture, fileName: 'renamed.csv' });

    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: 'DOCUMENT_DUPLICATE',
      details: { documentId: asDocument(first).id },
    });
    expect(await documentsOf(owner.organizationId)).toHaveLength(1);
    expect(storage.keys()).toHaveLength(1);
  });

  it('RN-07 the document limit applies to the import', async () => {
    const owner = await createAccount();
    for (let index = 0; index < PLAN_LIMITS.free.documents; index += 1) {
      await insertDocument(owner.organizationId, { status: 'failed' });
    }

    const response = await importCsv(owner, faqCsvFixture());

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'documents', limit: PLAN_LIMITS.free.documents },
    });
    expect(storage.keys()).toEqual([]);
  });

  it('SEG-09 the import writes a document.created audit event for a csv source', async () => {
    const owner = await createAccount();

    const created = asDocument(await importCsv(owner, faqCsvFixture('faq.csv')));

    const events = await sharedDb()
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, owner.organizationId),
          eq(auditEvents.type, 'document.created'),
        ),
      );
    expect(only(events)).toMatchObject({
      actorUserId: owner.userId,
      targetType: 'document',
      targetId: created.id,
      metadata: { title: 'faq.csv', sourceType: 'csv' },
    });
  });

  it('SEG-16 shares the upload rate limit of the organization', async () => {
    const owner = await createAccount();

    const statuses: number[] = [];
    for (let index = 0; index < UPLOAD_RATE_LIMIT.limit; index += 1) {
      statuses.push((await importCsv(owner, faqCsvFixture())).status);
    }
    const limited = await importCsv(owner, faqCsvFixture());

    expect(statuses.every((status) => status === 202 || status === 422)).toBe(true);
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('SEG-02 an agent gets FORBIDDEN', async () => {
    const owner = await createAccount();
    const agent = await createAccount(owner.organizationId, 'agent');

    const response = await importCsv(agent, faqCsvFixture());

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(storage.keys()).toEqual([]);
  });

  it('RN-01 importing into another organization answers NOT_FOUND', async () => {
    const owner = await createAccount();
    const outsider = await createAccount();

    const response = await importCsv(outsider, faqCsvFixture(), owner.organizationId);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(storage.keys()).toEqual([]);
  });
});

describe('FAQ CSV import realtime status', () => {
  it('RF-DOC-03 publishes one queued status to the organization room after the import', async () => {
    const owner = await createAccount();

    const response = await importCsv(owner, faqCsvFixture('Shipping FAQ.csv'));

    expect(response.status).toBe(202);
    expect(spy.publishedTo(owner.organizationId)).toEqual([
      queuedEvent(owner.organizationId, asDocument(response).id),
    ]);
  });

  it('RF-DOC-03 publishes nothing when the CSV is refused', async () => {
    const owner = await createAccount();

    const response = await importCsv(owner, csvOf('question,notes\nWhat time?,Nine\n'));

    expect(response.status).toBe(400);
    expect(spy.publishedTo(owner.organizationId)).toEqual([]);
  });
});
