import { asc, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it, vi } from 'vitest';
import { DOCUMENT_INGEST_JOB, EMBEDDING } from '../../../src/config/documents.js';
import { createLogger } from '../../../src/config/logger.js';
import {
  chunks,
  documents,
  faqEntries,
  jobs,
  kbVersions,
  organizations,
  type DocumentErrorCode,
  type DocumentSourceType,
  type NewDocument,
} from '../../../src/database/schema/index.js';
import {
  enqueue,
  HandlerRegistry,
  RetryLaterError,
  Worker,
  type JobContext,
} from '../../../src/jobs/index.js';
import { reserveEmbedCalls } from '../../../src/llm/embedding-guard.js';
import { LlmRateLimitError } from '../../../src/llm/errors.js';
import { FakeLlmProvider } from '../../../src/llm/fake-provider.js';
import { ExtractionCrashError } from '../../../src/modules/documents/extraction/errors.js';
import {
  createInlineExtractor,
  type TextExtractor,
} from '../../../src/modules/documents/extraction/text-extractor.js';
import {
  createDocumentIngestionHandler,
  DOCUMENT_INGEST_HANDLER_OPTIONS,
  type DocumentIngestionDeps,
} from '../../../src/modules/documents/index.js';
import { faqChunk } from '../../../src/modules/retrieval/chunking.js';
import {
  DOCUMENT_STATUS_EVENT,
  DocumentStatusPayloadSchema,
} from '../../../src/sockets/contracts.js';
import { noopRealtimeHub, type RealtimeHub } from '../../../src/sockets/index.js';
import { documentKey, MemoryStorage } from '../../../src/storage/index.js';
import { sharedDb } from '../../fixtures/app.js';
import { buildDocx, buildPdf } from '../../helpers/document-files.js';
import { buildOrganization } from '../../helpers/identity-rows.js';
import { buildJobContext } from '../../helpers/job-context.js';
import {
  buildChunk,
  buildDocument,
  buildEmbedding,
  buildFaqEntry,
} from '../../helpers/knowledge-rows.js';
import { captureLines } from '../../helpers/log-capture.js';
import { only } from '../../helpers/rows.js';
import { PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const NOON = new Date('2030-06-01T12:00:00Z');
const PARAGRAPH = 'Delivery takes three business days across the whole country.';
const NEW_PARAGRAPH = 'Delivery now takes two business days in every state of the country.';

interface PublishedEvent {
  organizationId: string;
  event: string;
  payload: unknown;
}

type FaqPairInput = readonly [question: string, answer: string];

class CountingProvider extends FakeLlmProvider {
  readonly embedded: string[] = [];

  override embed(texts: string[]): Promise<number[][]> {
    this.embedded.push(...texts);
    return super.embed(texts);
  }
}

class RateLimitedProvider extends FakeLlmProvider {
  override embed(): Promise<number[][]> {
    return Promise.reject(new LlmRateLimitError(1_000));
  }
}

const textBytes = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'utf8'));

const setup = (overrides: Partial<Omit<DocumentIngestionDeps, 'storage'>> = {}) => {
  const storage = new MemoryStorage();
  const events: PublishedEvent[] = [];
  const realtime: RealtimeHub = {
    ...noopRealtimeHub,
    publishToOrganization: (organizationId, event, payload) => {
      events.push({ organizationId, event, payload });
    },
  };
  const deps: DocumentIngestionDeps = {
    db: sharedDb(),
    storage,
    llm: new FakeLlmProvider(),
    extractor: createInlineExtractor(),
    fetchPage: () => Promise.reject(new Error('unexpected page fetch')),
    realtime,
    clock: () => NOON,
    logger: createLogger({ level: 'silent' }),
    embedDailyLimit: 100_000,
    sleep: () => Promise.resolve(),
    ...overrides,
  };
  return { storage, events, handler: createDocumentIngestionHandler(deps) };
};

const statusesOf = (events: readonly PublishedEvent[]) =>
  events.map((entry) => DocumentStatusPayloadSchema.parse(entry.payload));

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
    .values(
      buildDocument(organizationId, {
        id,
        revision: 1,
        storageKey: documentKey(organizationId, id),
        ...overrides,
      }),
    );
  return id;
};

const seedStored = async (
  storage: MemoryStorage,
  sourceType: DocumentSourceType,
  bytes: Uint8Array,
  overrides: Partial<NewDocument> = {},
) => {
  const organizationId = await seedOrganization();
  const documentId = await seedDocument(organizationId, {
    sourceType,
    sizeBytes: bytes.length,
    ...overrides,
  });
  await storage.put(documentKey(organizationId, documentId), Buffer.from(bytes));
  return { organizationId, documentId };
};

const seedFaq = async (pairs: readonly FaqPairInput[], overrides: Partial<NewDocument> = {}) => {
  const organizationId = await seedOrganization();
  const documentId = await seedDocument(organizationId, {
    title: 'FAQ',
    sourceType: 'faq',
    storageKey: null,
    contentHash: null,
    ...overrides,
  });
  await sharedDb()
    .insert(faqEntries)
    .values(
      pairs.map(([question, answer], position) =>
        buildFaqEntry(organizationId, documentId, { question, answer, position }),
      ),
    );
  return { organizationId, documentId };
};

const seedLiveDocument = async (storage: MemoryStorage, bytes: Uint8Array) => {
  const seeded = await seedStored(storage, 'txt', bytes, {
    version: 1,
    revision: 2,
    chunkCount: 1,
  });
  await sharedDb()
    .insert(chunks)
    .values(
      buildChunk(seeded.organizationId, seeded.documentId, {
        documentVersion: 1,
        content: PARAGRAPH,
      }),
    );
  return seeded;
};

const numberedPairs = (count: number): FaqPairInput[] =>
  Array.from({ length: count }, (_, index): FaqPairInput => [
    `Question number ${String(index + 1)}?`,
    `Answer number ${String(index + 1)}.`,
  ]);

const ingestContext = (documentId: string, revision = 1, overrides: Partial<JobContext> = {}) =>
  buildJobContext(DOCUMENT_INGEST_JOB.type, { documentId, revision }, overrides);

const documentRow = async (documentId: string) =>
  only(await sharedDb().select().from(documents).where(eq(documents.id, documentId)));

const chunksOf = (documentId: string) =>
  sharedDb()
    .select()
    .from(chunks)
    .where(eq(chunks.documentId, documentId))
    .orderBy(asc(chunks.position));

const storedKinds: readonly (readonly [DocumentSourceType, Uint8Array])[] = [
  ['pdf', buildPdf([[PARAGRAPH]])],
  [
    'docx',
    buildDocx([
      { kind: 'heading', level: 1, text: 'Delivery' },
      { kind: 'paragraph', text: PARAGRAPH },
    ]),
  ],
  ['txt', textBytes(PARAGRAPH)],
  ['md', textBytes(`# Delivery\n\n${PARAGRAPH}`)],
  ['csv', textBytes(`question,answer\nHow long is delivery?,${PARAGRAPH}\n`)],
];

const permanentFailures: readonly {
  code: DocumentErrorCode;
  sourceType: DocumentSourceType;
  bytes: Uint8Array;
}[] = [
  { code: 'DOCUMENT_NO_TEXT', sourceType: 'txt', bytes: textBytes('ok') },
  {
    code: 'DOCUMENT_ENCRYPTED',
    sourceType: 'pdf',
    bytes: buildPdf([['Secret content that nobody can read.']], { encrypted: true }),
  },
];

const expectReadyWithEmbeddings = async (documentId: string, revision: number) => {
  const rows = await chunksOf(documentId);
  expect(rows.length).toBeGreaterThan(0);
  expect(await documentRow(documentId)).toMatchObject({
    status: 'ready',
    progress: 100,
    errorCode: null,
    version: revision,
    chunkCount: rows.length,
  });
  for (const row of rows) {
    expect(row.documentVersion).toBe(revision);
    expect(row.embedding).toHaveLength(EMBEDDING.dimensions);
  }
  return rows;
};

describe('document.ingest job', { timeout: PGLITE_TIMEOUT_MS }, () => {
  it.each(storedKinds)(
    'RF-DOC-06 a queued %s document becomes ready with chunks and 768-dimension embeddings in one transaction',
    async (sourceType, bytes) => {
      const { storage, handler } = setup();
      const { documentId } = await seedStored(storage, sourceType, bytes);

      await handler(ingestContext(documentId));

      await expectReadyWithEmbeddings(documentId, 1);
    },
  );

  it('RF-DOC-06 a queued faq document becomes ready with chunks and 768-dimension embeddings in one transaction', async () => {
    const { handler } = setup();
    const pairs = numberedPairs(2);
    const { documentId } = await seedFaq(pairs);

    await handler(ingestContext(documentId));

    const rows = await expectReadyWithEmbeddings(documentId, 1);
    expect(rows.map((row) => row.content)).toEqual(
      pairs.map(([question, answer]) => faqChunk(question, answer).content),
    );
  });

  it('RF-DOC-03 each CSV row becomes exactly one chunk', async () => {
    const { storage, handler } = setup();
    const pairs = numberedPairs(3);
    const csv = ['question,answer', ...pairs.map(([question, answer]) => `${question},${answer}`)];
    const { documentId } = await seedStored(storage, 'csv', textBytes(csv.join('\n')));

    await handler(ingestContext(documentId));

    expect((await chunksOf(documentId)).map((row) => row.content)).toEqual(
      pairs.map(([question, answer]) => faqChunk(question, answer).content),
    );
  });

  it('RF-DOC-07 publishes queued, processing, progress and ready to the organization room', async () => {
    const dayLimit = 10;
    let now = new Date('2032-02-01T12:00:00Z');
    const { events, handler } = setup({
      clock: () => now,
      embedDailyLimit: dayLimit,
      batchSize: 3,
    });
    const { organizationId, documentId } = await seedFaq(numberedPairs(10));
    await reserveEmbedCalls(sharedDb(), dayLimit, now, dayLimit);

    await expect(handler(ingestContext(documentId))).rejects.toBeInstanceOf(RetryLaterError);
    now = new Date('2032-02-02T00:00:00Z');
    await handler(ingestContext(documentId));

    const targets = new Set(events.map((entry) => `${entry.organizationId} ${entry.event}`));
    expect([...targets]).toEqual([`${organizationId} ${DOCUMENT_STATUS_EVENT}`]);
    expect(statusesOf(events).map(({ status, progress }) => [status, progress])).toEqual([
      ['processing', 0],
      ['queued', 0],
      ['processing', 0],
      ['processing', 30],
      ['processing', 60],
      ['processing', 90],
      ['ready', 100],
    ]);
  });

  it('RF-DOC-08 a provider 429 reschedules without spending an attempt', async () => {
    const db = sharedDb();
    const sleep = vi.fn(() => Promise.resolve());
    const { storage, handler } = setup({ llm: new RateLimitedProvider(), sleep });
    const { documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH));
    const jobId = await enqueue(db, {
      type: DOCUMENT_INGEST_JOB.type,
      payload: { documentId, revision: 1 },
      maxAttempts: DOCUMENT_INGEST_JOB.maxAttempts,
    });
    const worker = new Worker({
      db,
      registry: new HandlerRegistry().register(
        DOCUMENT_INGEST_JOB.type,
        handler,
        DOCUMENT_INGEST_HANDLER_OPTIONS,
      ),
      logger: createLogger({ level: 'silent' }),
    });

    await worker.runOnce();

    expect(only(await db.select().from(jobs).where(eq(jobs.id, jobId)))).toMatchObject({
      status: 'queued',
      attempts: 0,
    });
    expect(sleep).toHaveBeenCalledTimes(EMBEDDING.maxRateLimitWaits);
    expect((await documentRow(documentId)).status).toBe('queued');
  });

  it('RF-DOC-08 the last failed attempt marks the document failed with PROCESSING_FAILED', async () => {
    const crashing: TextExtractor = {
      extract: () => Promise.reject(new ExtractionCrashError('boom')),
    };
    const { storage, handler } = setup({ extractor: crashing });
    const { documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH));

    await expect(handler(ingestContext(documentId))).rejects.toBeInstanceOf(ExtractionCrashError);
    expect(await documentRow(documentId)).toMatchObject({ status: 'processing', errorCode: null });

    await expect(
      handler(ingestContext(documentId, 1, { attempt: 4, isFinalAttempt: true })),
    ).rejects.toBeInstanceOf(ExtractionCrashError);
    expect(await documentRow(documentId)).toMatchObject({
      status: 'failed',
      errorCode: 'PROCESSING_FAILED',
    });
  });

  it.each(permanentFailures)(
    'RF-DOC-08 $code fails at once without retry',
    async ({ code, sourceType, bytes }) => {
      const { storage, events, handler } = setup();
      const { documentId } = await seedStored(storage, sourceType, bytes);

      await expect(handler(ingestContext(documentId))).resolves.toBeUndefined();

      expect(await documentRow(documentId)).toMatchObject({ status: 'failed', errorCode: code });
      expect(statusesOf(events).at(-1)).toMatchObject({ status: 'failed', errorCode: code });
      expect(await chunksOf(documentId)).toEqual([]);
    },
  );

  it('RF-DOC-09 the swap to the new version is atomic', async () => {
    const inline = createInlineExtractor();
    const target = { documentId: '' };
    const versionsWhileProcessing: number[] = [];
    const extractor: TextExtractor = {
      extract: async (kind, bytes) => {
        const rows = await chunksOf(target.documentId);
        versionsWhileProcessing.push(...rows.map((row) => row.documentVersion));
        return inline.extract(kind, bytes);
      },
    };
    const { storage, handler } = setup({ extractor });
    const { documentId } = await seedLiveDocument(storage, textBytes(NEW_PARAGRAPH));
    target.documentId = documentId;

    await handler(ingestContext(documentId, 2));

    expect(versionsWhileProcessing).toEqual([1]);
    const rows = await expectReadyWithEmbeddings(documentId, 2);
    expect(rows.map((row) => row.content)).toEqual([NEW_PARAGRAPH]);
  });

  it('RF-DOC-09 a failed run keeps the previous version live', async () => {
    const { storage, handler } = setup();
    const { documentId } = await seedLiveDocument(storage, textBytes('ok'));

    await handler(ingestContext(documentId, 2));

    expect(await documentRow(documentId)).toMatchObject({
      status: 'failed',
      errorCode: 'DOCUMENT_NO_TEXT',
      version: 1,
      chunkCount: 1,
    });
    const rows = await chunksOf(documentId);
    expect(rows.map((row) => [row.documentVersion, row.content])).toEqual([[1, PARAGRAPH]]);
  });

  it('a stale revision job does nothing', async () => {
    const { storage, events, handler } = setup();
    const { documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH), {
      revision: 3,
    });

    await handler(ingestContext(documentId, 2));

    expect(await documentRow(documentId)).toMatchObject({ status: 'queued', version: 0 });
    expect(await chunksOf(documentId)).toEqual([]);
    expect(events).toEqual([]);
  });

  it('a stale revision job cannot overwrite a newer run', async () => {
    const inline = createInlineExtractor();
    const target = { documentId: '' };
    const extractor: TextExtractor = {
      extract: async (kind, bytes) => {
        await sharedDb()
          .update(documents)
          .set({ revision: 2, status: 'queued' })
          .where(eq(documents.id, target.documentId));
        return inline.extract(kind, bytes);
      },
    };
    const { storage, events, handler } = setup({ extractor });
    const { documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH));
    target.documentId = documentId;

    await handler(ingestContext(documentId, 1));

    expect(await documentRow(documentId)).toMatchObject({
      status: 'queued',
      revision: 2,
      version: 0,
    });
    expect(await chunksOf(documentId)).toEqual([]);
    expect(statusesOf(events).map(({ status }) => status)).not.toContain('ready');
  });

  it('a job for a deleted document inserts nothing', async () => {
    const inline = createInlineExtractor();
    const target = { documentId: '' };
    const extractor: TextExtractor = {
      extract: async (kind, bytes) => {
        await sharedDb().delete(documents).where(eq(documents.id, target.documentId));
        return inline.extract(kind, bytes);
      },
    };
    const { storage, handler } = setup({ extractor });
    const { documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH));
    target.documentId = documentId;
    const missingId = uuidv7();

    await expect(handler(ingestContext(missingId))).resolves.toBeUndefined();
    await expect(handler(ingestContext(documentId))).resolves.toBeUndefined();

    expect(await chunksOf(documentId)).toEqual([]);
    expect(await chunksOf(missingId)).toEqual([]);
  });

  it('RN-07 a run whose chunks would pass the plan limit fails with PLAN_LIMIT_REACHED', async () => {
    const { storage, handler } = setup();
    const { organizationId, documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH));
    await seedDocument(organizationId, { status: 'ready', version: 1, chunkCount: 2000 });

    await handler(ingestContext(documentId));

    expect(await documentRow(documentId)).toMatchObject({
      status: 'failed',
      errorCode: 'PLAN_LIMIT_REACHED',
    });
    expect(await chunksOf(documentId)).toEqual([]);
  });

  it('SEG-11 ingestion stops at the platform daily embedding limit and resumes the next UTC day', async () => {
    const dayLimit = 1;
    let now = new Date('2033-03-10T12:00:00Z');
    const { storage, handler } = setup({ clock: () => now, embedDailyLimit: dayLimit });
    const { documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH));
    await reserveEmbedCalls(sharedDb(), dayLimit, now, dayLimit);

    const rescheduled = await handler(ingestContext(documentId)).catch((error: unknown) => error);
    expect(rescheduled).toBeInstanceOf(RetryLaterError);
    expect(rescheduled).toHaveProperty('delayMs', 12 * 60 * 60 * 1000);
    expect(await documentRow(documentId)).toMatchObject({ status: 'queued', progress: 0 });
    expect(await chunksOf(documentId)).toEqual([]);

    now = new Date('2033-03-11T00:00:00Z');
    await handler(ingestContext(documentId));

    await expectReadyWithEmbeddings(documentId, 1);
  });

  it('unchanged chunks are not embedded again', async () => {
    const llm = new CountingProvider();
    const { handler } = setup({ llm });
    const [kept, added] = numberedPairs(2);
    if (kept === undefined || added === undefined) throw new Error('expected two pairs');
    const keptContent = faqChunk(...kept).content;
    const { organizationId, documentId } = await seedFaq([kept, added], {
      version: 1,
      revision: 2,
      chunkCount: 1,
    });
    await sharedDb()
      .insert(chunks)
      .values(buildChunk(organizationId, documentId, { documentVersion: 1, content: keptContent }));

    await handler(ingestContext(documentId, 2));

    expect(llm.embedded).toEqual([faqChunk(...added).content]);
    const rows = await expectReadyWithEmbeddings(documentId, 2);
    expect(rows.find((row) => row.content === keptContent)?.embedding).toEqual(buildEmbedding());
  });

  it('bumps the knowledge base version on swap', async () => {
    const { storage, handler } = setup();
    const { organizationId, documentId } = await seedStored(storage, 'txt', textBytes(PARAGRAPH));
    await sharedDb().insert(kbVersions).values({ organizationId, version: 5 });

    await handler(ingestContext(documentId));

    const rows = await sharedDb()
      .select()
      .from(kbVersions)
      .where(eq(kbVersions.organizationId, organizationId));
    expect(only(rows).version).toBe(6);
  });

  it('calls extendLease between embedding batches', async () => {
    const extendLease = vi.fn(() => Promise.resolve(true));
    const { handler } = setup({ batchSize: 2 });
    const { documentId } = await seedFaq(numberedPairs(5));

    await handler(ingestContext(documentId, 1, { extendLease }));

    expect(extendLease).toHaveBeenCalledTimes(2);
  });

  it('SEG-18 ingestion logs ids and sizes, never document content', async () => {
    const { destination, raw } = captureLines();
    const secret = 'purple-giraffe-42';
    const { storage, handler } = setup({
      logger: createLogger({ level: 'info', destination }),
    });
    const { documentId } = await seedStored(
      storage,
      'txt',
      textBytes(`${PARAGRAPH} The internal code word is ${secret}.`),
    );

    await handler(ingestContext(documentId));

    const output = raw();
    expect(output).toContain(documentId);
    expect(output).toContain('sizeBytes');
    expect(output).not.toContain(secret);
    expect(output).not.toContain('business days');
  });
});
