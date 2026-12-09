import { asc, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { reembedDocuments } from '../../scripts/reembed.js';
import { DOCUMENT_INGEST_JOB } from '../../src/config/documents.js';
import { createLogger } from '../../src/config/logger.js';
import {
  documents,
  jobs,
  organizations,
  type NewDocument,
} from '../../src/database/schema/index.js';
import { sharedDb } from '../fixtures/app.js';
import { buildOrganization } from '../helpers/identity-rows.js';
import { buildDocument } from '../helpers/knowledge-rows.js';
import { captureLines } from '../helpers/log-capture.js';
import { createRealtimeSpy, queuedEvent } from '../helpers/realtime-spy.js';
import { PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const NOW = new Date('2031-04-01T09:00:00Z');

const seedOrganization = async (): Promise<string> => {
  const organization = buildOrganization();
  await sharedDb().insert(organizations).values(organization);
  return organization.id;
};

const seedDocument = async (
  organizationId: string,
  overrides: Partial<NewDocument> = {},
): Promise<string> => {
  const id = uuidv7();
  await sharedDb()
    .insert(documents)
    .values(buildDocument(organizationId, { id, status: 'ready', ...overrides }));
  return id;
};

const jobsFor = async (documentId: string) =>
  (await sharedDb().select().from(jobs).orderBy(asc(jobs.id))).filter(
    (job) => (job.payload as { documentId?: string }).documentId === documentId,
  );

const documentRow = async (documentId: string) => {
  const [row] = await sharedDb().select().from(documents).where(eq(documents.id, documentId));
  if (row === undefined) throw new Error('expected the document row');
  return row;
};

describe('reembed script', { timeout: PGLITE_TIMEOUT_MS }, () => {
  it('RF-AI-13 queues every indexed document across organizations with reembed true', async () => {
    const first = await seedOrganization();
    const second = await seedOrganization();
    const ids = [
      await seedDocument(first, { version: 3, revision: 3 }),
      await seedDocument(second, { version: 1, revision: 1 }),
      await seedDocument(second, { version: 2, revision: 2, status: 'failed' }),
    ];
    const { events, realtime } = createRealtimeSpy();
    const lines = captureLines();
    const logger = createLogger({ level: 'info', destination: lines.destination });

    const result = await reembedDocuments({ db: sharedDb(), clock: () => NOW, logger, realtime });

    expect(result.queued).toBeGreaterThanOrEqual(3);
    for (const id of ids) {
      const row = await documentRow(id);
      expect(row).toMatchObject({ status: 'queued', progress: 0, errorCode: null });
      expect(row.updatedAt).toEqual(NOW);
      const queued = await jobsFor(id);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({
        type: DOCUMENT_INGEST_JOB.type,
        payload: { documentId: id, revision: row.revision, reembed: true },
      });
    }
    expect(await documentRow(ids[0] ?? '')).toMatchObject({ revision: 4, version: 3 });
    expect(events).toContainEqual(queuedEvent(first, ids[0] ?? ''));
    const output = lines.raw();
    expect(output).toContain('"queued"');
    expect(output).not.toContain('Delivery policy');
    for (const id of ids) expect(output).not.toContain(id);
  });

  it('RF-AI-13 documents that were never indexed are skipped', async () => {
    const organizationId = await seedOrganization();
    const fresh = await seedDocument(organizationId, {
      version: 0,
      revision: 1,
      status: 'queued',
    });

    await reembedDocuments({
      db: sharedDb(),
      clock: () => NOW,
      logger: createLogger({ level: 'silent' }),
    });

    expect(await documentRow(fresh)).toMatchObject({ revision: 1, status: 'queued' });
    expect(await jobsFor(fresh)).toEqual([]);
  });

  it('RF-AI-13 documents of deleted organizations are skipped', async () => {
    const organization = buildOrganization({ deletedAt: new Date('2031-03-01T00:00:00Z') });
    await sharedDb().insert(organizations).values(organization);
    const id = await seedDocument(organization.id, { version: 1, revision: 1 });

    await reembedDocuments({
      db: sharedDb(),
      clock: () => NOW,
      logger: createLogger({ level: 'silent' }),
    });

    expect(await documentRow(id)).toMatchObject({ revision: 1, status: 'ready' });
    expect(await jobsFor(id)).toEqual([]);
  });
});
