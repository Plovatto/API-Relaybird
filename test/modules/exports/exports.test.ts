import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { beforeAll, describe, expect, it } from 'vitest';
import { EXPORT_LIMITS } from '../../../src/config/conversations.js';
import {
  auditEvents,
  conversations,
  exports,
  jobs,
  memberships,
  messages,
  organizations,
  visitors,
} from '../../../src/database/schema/index.js';
import { createConversationExportHandler } from '../../../src/modules/exports/index.js';
import { exportKey, MemoryStorage, STORAGE_DELETE_JOB } from '../../../src/storage/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { parseCsvRows } from '../../helpers/csv-rows.js';
import { buildExport } from '../../helpers/export-rows.js';
import { buildJobContext } from '../../helpers/job-context.js';
import { PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';
import { buildConversation, buildMessage, buildVisitor } from '../../helpers/widget-rows.js';

const NOW = new Date('2026-06-15T12:00:00.000Z');

let now = NOW;
const storage = new MemoryStorage();
const clock = () => now;
let app: ReturnType<typeof buildTestApp>;

interface ExportBody {
  export: {
    id: string;
    status: string;
    periodFrom: string;
    periodTo: string;
    rowCount: number | null;
    sizeBytes: number | null;
    errorCode: string | null;
    expiresAt: string | null;
  };
}

beforeAll(() => {
  app = buildTestApp({ storage, clock });
});

const requestExport = (account: TestAccount, body: object, orgId = account.organizationId) =>
  request(app)
    .post(`/api/orgs/${orgId}/exports/conversations`)
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const readExport = (account: TestAccount, id: string) =>
  request(app)
    .get(`/api/orgs/${account.organizationId}/exports/${id}`)
    .set('Cookie', account.cookie);

const download = (account: TestAccount, id: string, orgId = account.organizationId) =>
  request(app)
    .get(`/api/orgs/${orgId}/exports/${id}/download`)
    .set('Cookie', account.cookie)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        done(null, Buffer.concat(chunks));
      });
    });

const runJob = async (organizationId: string, exportId: string, isFinalAttempt = false) => {
  const handler = createConversationExportHandler({ db: sharedDb(), storage, clock });
  await handler(
    buildJobContext('conversations.export', { organizationId, exportId }, { isFinalAttempt }),
  );
};

const newOwner = async (): Promise<TestAccount> => createAccount(app);

const seedConversation = async (
  organizationId: string,
  createdAt: string,
  visitorOverrides: Partial<typeof visitors.$inferInsert> = {},
) => {
  const visitor = buildVisitor(organizationId, { name: 'Ana', ...visitorOverrides });
  await sharedDb().insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id, {
    createdAt: new Date(createdAt),
  });
  await sharedDb().insert(conversations).values(conversation);
  return conversation;
};

const seedMessage = async (
  organizationId: string,
  conversationId: string,
  overrides: Partial<typeof messages.$inferInsert>,
) => {
  const row = buildMessage(organizationId, conversationId, overrides);
  await sharedDb().insert(messages).values(row);
  return row;
};

const queuedExportId = async (account: TestAccount, from: string, to: string) => {
  const response = await requestExport(account, { from, to });
  return (response.body as ExportBody).export.id;
};

describe('conversation export', { timeout: PGLITE_TIMEOUT_MS }, () => {
  it('RF-HUM-10 an owner requests an export, the job builds it and the download returns the CSV', async () => {
    const owner = await newOwner();
    const conversation = await seedConversation(owner.organizationId, '2026-06-10T15:00:00.000Z', {
      email: 'ana@example.com',
      consentAt: new Date('2026-06-10T14:00:00.000Z'),
    });
    await seedMessage(owner.organizationId, conversation.id, {
      content: 'Hello, "team"\r\nsecond line',
      createdAt: new Date('2026-06-10T15:00:01.000Z'),
    });
    await seedMessage(owner.organizationId, conversation.id, {
      authorType: 'agent',
      content: '=SUM(1,2)',
      isInternalNote: true,
      createdAt: new Date('2026-06-10T15:00:02.000Z'),
    });
    await seedMessage(owner.organizationId, conversation.id, {
      authorType: 'ai',
      content: 'partial',
      status: 'streaming',
      createdAt: new Date('2026-06-10T15:00:03.000Z'),
    });

    const created = await requestExport(owner, { from: '2026-06-10', to: '2026-06-10' });
    expect(created.status).toBe(202);
    const id = (created.body as ExportBody).export.id;
    expect(created.body).toMatchObject({ export: { status: 'queued', rowCount: null } });
    await runJob(owner.organizationId, id);

    const status = await readExport(owner, id);
    expect(status.body).toMatchObject({
      export: { status: 'ready', rowCount: 2, periodFrom: '2026-06-10', periodTo: '2026-06-10' },
    });

    const file = await download(owner, id);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="relaybird-conversations-2026-06-10_2026-06-10.csv"',
    );
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['cache-control']).toBe('no-store');
    const bytes = file.body as Buffer;
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.toString('utf8');
    expect(text.includes('\r\n')).toBe(true);
    const rows = parseCsvRows(text.slice(1));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual([
      'conversation_id',
      'conversation_created_at',
      'status',
      'closed_by',
      'handoff_reason',
      'visitor_locale',
      'visitor_name',
      'visitor_email',
      'page_url',
      'message_id',
      'message_created_at',
      'author_type',
      'author_name',
      'is_internal_note',
      'content',
    ]);
    expect(rows[1]?.slice(0, 1)).toEqual([conversation.id]);
    expect(rows[1]?.slice(6, 8)).toEqual(['Ana', 'ana@example.com']);
    expect(rows[1]?.slice(11, 15)).toEqual([
      'visitor',
      'Ana',
      'false',
      'Hello, "team"\r\nsecond line',
    ]);
    expect(rows[2]?.slice(11, 15)).toEqual(['agent', '', 'true', "'=SUM(1,2)"]);
  });

  it('RF-HUM-10 a period over 90 days answers VALIDATION_FAILED', async () => {
    const owner = await newOwner();
    const response = await requestExport(owner, { from: '2026-03-01', to: '2026-06-01' });
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const exact = await requestExport(owner, { from: '2026-03-17', to: '2026-06-14' });
    expect(exact.status).toBe(202);
  });

  it('RF-HUM-10 a to before from and a future to are refused', async () => {
    const owner = await newOwner();
    const reversed = await requestExport(owner, { from: '2026-06-10', to: '2026-06-09' });
    expect(reversed.status).toBe(400);
    expect(reversed.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const future = await requestExport(owner, { from: '2026-06-10', to: '2026-06-16' });
    expect(future.status).toBe(400);
    expect(future.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const malformed = await requestExport(owner, { from: 'yesterday', to: '2026-06-10' });
    expect(malformed.status).toBe(400);
  });

  it('RF-HUM-10 today follows the organization time zone', async () => {
    const owner = await newOwner();
    const zoned = await newOwner();
    await sharedDb()
      .update(organizations)
      .set({ timezone: 'Pacific/Kiritimati' })
      .where(eq(organizations.id, zoned.organizationId));
    const body = { from: '2026-06-16', to: '2026-06-16' };
    expect((await requestExport(owner, body)).status).toBe(400);
    expect((await requestExport(zoned, body)).status).toBe(202);
  });

  it('RF-HUM-10 period boundaries follow the organization time zone', async () => {
    const owner = await newOwner();
    const before = await seedConversation(owner.organizationId, '2026-06-10T02:59:59.000Z');
    const first = await seedConversation(owner.organizationId, '2026-06-10T03:00:00.000Z');
    const last = await seedConversation(owner.organizationId, '2026-06-11T02:59:59.000Z');
    const after = await seedConversation(owner.organizationId, '2026-06-11T03:00:00.000Z');
    for (const conversation of [before, first, last, after]) {
      await seedMessage(owner.organizationId, conversation.id, {});
    }
    const id = await queuedExportId(owner, '2026-06-10', '2026-06-10');
    await runJob(owner.organizationId, id);
    const file = await download(owner, id);
    const ids = parseCsvRows((file.body as Buffer).toString('utf8').slice(1))
      .slice(1)
      .map((row) => row[0]);
    expect(ids.sort()).toEqual([first.id, last.id].sort());
  });

  it('SEG-02 agents get 403 on every export route', async () => {
    const owner = await newOwner();
    const agent = await createAccount(app, owner.organizationId, 'agent');
    const admin = await createAccount(app, owner.organizationId, 'admin');
    const id = await queuedExportId(owner, '2026-06-01', '2026-06-02');
    const base = `/api/orgs/${owner.organizationId}/exports`;
    const post = await request(app)
      .post(`${base}/conversations`)
      .set('Origin', webOrigin)
      .set('Cookie', agent.cookie)
      .send({ from: '2026-06-01', to: '2026-06-02' });
    const status = await request(app).get(`${base}/${id}`).set('Cookie', agent.cookie);
    const file = await request(app).get(`${base}/${id}/download`).set('Cookie', agent.cookie);
    expect([post.status, status.status, file.status]).toEqual([403, 403, 403]);
    const asAdmin = await request(app).get(`${base}/${id}`).set('Cookie', admin.cookie);
    expect(asAdmin.status).toBe(200);
  });

  it('RN-01 another organization export answers NOT_FOUND', async () => {
    const owner = await newOwner();
    const other = await newOwner();
    const id = await queuedExportId(owner, '2026-06-01', '2026-06-02');
    await runJob(owner.organizationId, id);
    const status = await request(app)
      .get(`/api/orgs/${other.organizationId}/exports/${id}`)
      .set('Cookie', other.cookie);
    const file = await download(other, id);
    expect(status.status).toBe(404);
    expect(file.status).toBe(404);
  });

  it('RF-HUM-10 downloading before ready or after expires_at answers NOT_FOUND', async () => {
    const owner = await newOwner();
    const id = await queuedExportId(owner, '2026-06-01', '2026-06-02');
    expect((await download(owner, id)).status).toBe(404);
    await runJob(owner.organizationId, id);
    expect((await download(owner, id)).status).toBe(200);
    now = new Date(NOW.getTime() + EXPORT_LIMITS.ttlMs);
    try {
      expect((await download(owner, id)).status).toBe(404);
    } finally {
      now = NOW;
    }
  });

  it('PRIV-05 the file is scheduled for deletion 24 hours after it is ready', async () => {
    const owner = await newOwner();
    const id = await queuedExportId(owner, '2026-06-01', '2026-06-02');
    await runJob(owner.organizationId, id);
    const expiresAt = new Date(NOW.getTime() + EXPORT_LIMITS.ttlMs);
    const body = await readExport(owner, id);
    expect((body.body as ExportBody).export.expiresAt).toBe(expiresAt.toISOString());
    const scheduled = (await sharedDb().select().from(jobs)).filter(
      (job) => job.type === STORAGE_DELETE_JOB,
    );
    expect(scheduled).toContainEqual(
      expect.objectContaining({
        payload: { key: exportKey(owner.organizationId, id) },
        runAt: expiresAt,
      }),
    );
  });

  it('SEG-16 the sixth export within an hour answers RATE_LIMITED', async () => {
    const owner = await newOwner();
    for (let index = 0; index < EXPORT_LIMITS.requestRateLimit.limit; index += 1) {
      expect((await requestExport(owner, { from: '2026-06-01', to: '2026-06-02' })).status).toBe(
        202,
      );
    }
    const blocked = await requestExport(owner, { from: '2026-06-01', to: '2026-06-02' });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: 3600 },
    });
    expect(blocked.headers['retry-after']).toBe('3600');
    now = new Date(NOW.getTime() + EXPORT_LIMITS.requestRateLimit.windowMs + 1000);
    try {
      expect((await requestExport(owner, { from: '2026-06-01', to: '2026-06-02' })).status).toBe(
        202,
      );
    } finally {
      now = NOW;
    }
  });

  it('RF-ORG-11 the export is audited with its period only', async () => {
    const owner = await newOwner();
    const id = await queuedExportId(owner, '2026-06-01', '2026-06-02');
    const events = await sharedDb()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.organizationId, owner.organizationId));
    expect(events.filter((event) => event.type === 'conversations.exported')).toMatchObject([
      { targetType: 'export', targetId: id, metadata: { from: '2026-06-01', to: '2026-06-02' } },
    ]);
  });

  it('RF-HUM-10 the member name is used for agent messages', async () => {
    const owner = await newOwner();
    const agent = await createAccount(app, owner.organizationId, 'agent');
    const [membership] = await sharedDb()
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, agent.userId),
          eq(memberships.organizationId, owner.organizationId),
        ),
      );
    await sharedDb()
      .update(memberships)
      .set({ displayName: 'Bea' })
      .where(eq(memberships.id, membership?.id ?? uuidv7()));
    const conversation = await seedConversation(owner.organizationId, '2026-06-10T15:00:00.000Z');
    await seedMessage(owner.organizationId, conversation.id, {
      authorType: 'agent',
      authorMembershipId: membership?.id ?? uuidv7(),
    });
    const id = await queuedExportId(owner, '2026-06-10', '2026-06-10');
    await runJob(owner.organizationId, id);
    const file = await download(owner, id);
    const rows = parseCsvRows((file.body as Buffer).toString('utf8').slice(1));
    expect(rows[1]?.[12]).toBe('Bea');
  });

  it('SEG-20 the export masks visitor emails in a demo organization', async () => {
    const owner = await newOwner();
    await sharedDb()
      .update(organizations)
      .set({ isDemo: true })
      .where(eq(organizations.id, owner.organizationId));
    const conversation = await seedConversation(owner.organizationId, '2026-06-10T15:00:00.000Z', {
      email: 'ana@gmail.com',
      consentAt: new Date('2026-06-10T14:00:00.000Z'),
    });
    await seedMessage(owner.organizationId, conversation.id, {});
    const id = await queuedExportId(owner, '2026-06-10', '2026-06-10');
    await runJob(owner.organizationId, id);
    const text = ((await download(owner, id)).body as Buffer).toString('utf8');
    expect(parseCsvRows(text.slice(1))[1]?.[7]).toBe('a•••@g•••.com');
    expect(text.includes('ana@gmail.com')).toBe(false);
  });

  it('RN-01 the CSV never contains another organization conversations', async () => {
    const owner = await newOwner();
    const other = await newOwner();
    const mine = await seedConversation(owner.organizationId, '2026-06-10T15:00:00.000Z');
    const theirs = await seedConversation(other.organizationId, '2026-06-10T15:00:00.000Z');
    await seedMessage(owner.organizationId, mine.id, {});
    await seedMessage(other.organizationId, theirs.id, { content: 'secret of the other org' });
    const id = await queuedExportId(owner, '2026-06-10', '2026-06-10');
    await runJob(owner.organizationId, id);
    const text = ((await download(owner, id)).body as Buffer).toString('utf8');
    const ids = parseCsvRows(text.slice(1))
      .slice(1)
      .map((row) => row[0]);
    expect(ids).toEqual([mine.id]);
    expect(text.includes('secret of the other org')).toBe(false);
  });

  it('PRIV-05 a file stored before a failed publish is deleted on the final attempt', async () => {
    const owner = await newOwner();
    const row = buildExport(owner.organizationId, {
      periodFrom: '2026-06-01',
      periodTo: '2026-06-02',
    });
    await sharedDb().insert(exports).values(row);
    let calls = 0;
    const flaky = () => {
      calls += 1;
      if (calls === 2) throw new Error('clock down');
      return NOW;
    };
    const handler = createConversationExportHandler({ db: sharedDb(), storage, clock: flaky });
    await expect(
      handler(
        buildJobContext(
          'conversations.export',
          { organizationId: owner.organizationId, exportId: row.id },
          { isFinalAttempt: true },
        ),
      ),
    ).rejects.toThrow('clock down');
    expect(await storage.get(exportKey(owner.organizationId, row.id))).toBeUndefined();
    expect((await readExport(owner, row.id)).body).toMatchObject({
      export: { status: 'failed', errorCode: 'PROCESSING_FAILED' },
    });
  });

  it('RF-HUM-10 an export larger than the cap fails with EXPORT_TOO_LARGE', async () => {
    const owner = await newOwner();
    const conversation = await seedConversation(owner.organizationId, '2026-06-10T15:00:00.000Z');
    const chunk = 'x'.repeat(1024 * 1024);
    for (let index = 0; index < 21; index += 1) {
      await seedMessage(owner.organizationId, conversation.id, {
        content: chunk,
        createdAt: new Date(`2026-06-10T15:00:${String(index).padStart(2, '0')}.000Z`),
      });
    }
    const id = await queuedExportId(owner, '2026-06-10', '2026-06-10');
    await runJob(owner.organizationId, id);
    const status = await readExport(owner, id);
    expect(status.body).toMatchObject({
      export: { status: 'failed', errorCode: 'EXPORT_TOO_LARGE', sizeBytes: null },
    });
    expect((await download(owner, id)).status).toBe(404);
  });

  it('RF-HUM-10 a storage failure on the final attempt fails with PROCESSING_FAILED', async () => {
    const owner = await newOwner();
    const row = buildExport(owner.organizationId, {
      periodFrom: '2026-06-01',
      periodTo: '2026-06-02',
    });
    await sharedDb().insert(exports).values(row);
    const broken = {
      put: () => Promise.reject(new Error('storage down')),
      delete: () => Promise.resolve(),
    } as unknown as MemoryStorage;
    const handler = createConversationExportHandler({ db: sharedDb(), storage: broken, clock });
    const context = buildJobContext('conversations.export', {
      organizationId: owner.organizationId,
      exportId: row.id,
    });
    await expect(handler(context)).rejects.toThrow('storage down');
    expect((await readExport(owner, row.id)).body).toMatchObject({ export: { status: 'running' } });
    await expect(handler({ ...context, isFinalAttempt: true })).rejects.toThrow('storage down');
    expect((await readExport(owner, row.id)).body).toMatchObject({
      export: { status: 'failed', errorCode: 'PROCESSING_FAILED' },
    });
  });
});
