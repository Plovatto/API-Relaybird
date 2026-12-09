import { eq } from 'drizzle-orm';
import { DOCUMENT_INGEST_JOB } from '../../src/config/documents.js';
import { createLogger } from '../../src/config/logger.js';
import type { Database } from '../../src/database/client.js';
import { documents } from '../../src/database/schema/index.js';
import type { JobContext } from '../../src/jobs/index.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { createInlineExtractor } from '../../src/modules/documents/extraction/text-extractor.js';
import {
  createDocumentIngestionHandler,
  type DocumentIngestionDeps,
} from '../../src/modules/documents/index.js';
import { MemoryStorage } from '../../src/storage/index.js';
import { buildJobContext } from './job-context.js';
import { createRealtimeSpy } from './realtime-spy.js';
import { only } from './rows.js';

const NOON = new Date('2030-06-01T12:00:00Z');

export const buildIngestionDeps = (
  db: Database,
  overrides: Partial<Omit<DocumentIngestionDeps, 'storage'>> = {},
  storage = new MemoryStorage(),
) => {
  const { events, realtime } = createRealtimeSpy();
  const deps: DocumentIngestionDeps = {
    db,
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

export const ingestContext = (
  documentId: string,
  revision = 1,
  overrides: Partial<JobContext> = {},
) => buildJobContext(DOCUMENT_INGEST_JOB.type, { documentId, revision }, overrides);

export const reembedContext = (documentId: string, revision: number) =>
  buildJobContext(DOCUMENT_INGEST_JOB.type, { documentId, revision, reembed: true });

export const findDocumentRow = async (db: Database, documentId: string) =>
  only(await db.select().from(documents).where(eq(documents.id, documentId)));
