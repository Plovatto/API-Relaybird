import { eq } from 'drizzle-orm';
import { DOCUMENT_INGEST_JOB } from '../../src/config/documents.js';
import { createLogger } from '../../src/config/logger.js';
import { documents } from '../../src/database/schema/index.js';
import type { JobContext } from '../../src/jobs/index.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { createInlineExtractor } from '../../src/modules/documents/extraction/text-extractor.js';
import {
  createDocumentIngestionHandler,
  type DocumentIngestionDeps,
} from '../../src/modules/documents/index.js';
import { DocumentStatusPayloadSchema } from '../../src/sockets/contracts.js';
import { noopRealtimeHub, type RealtimeHub } from '../../src/sockets/index.js';
import { MemoryStorage } from '../../src/storage/index.js';
import { sharedDb } from '../fixtures/app.js';
import { buildJobContext } from './job-context.js';
import { only } from './rows.js';

const NOON = new Date('2030-06-01T12:00:00Z');

export interface PublishedEvent {
  organizationId: string;
  event: string;
  payload: unknown;
}

export const setupIngestion = (
  overrides: Partial<Omit<DocumentIngestionDeps, 'storage'>> = {},
  storage = new MemoryStorage(),
) => {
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

export const statusesOf = (events: readonly PublishedEvent[]) =>
  events.map((entry) => DocumentStatusPayloadSchema.parse(entry.payload));

export const ingestContext = (
  documentId: string,
  revision = 1,
  overrides: Partial<JobContext> = {},
) => buildJobContext(DOCUMENT_INGEST_JOB.type, { documentId, revision }, overrides);

export const documentRow = async (documentId: string) =>
  only(await sharedDb().select().from(documents).where(eq(documents.id, documentId)));
