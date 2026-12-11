import { asc, eq } from 'drizzle-orm';
import type { Express } from 'express';
import { v7 as uuidv7 } from 'uuid';
import { afterEach } from 'vitest';
import { DOCUMENT_INGEST_JOB } from '../../src/config/documents.js';
import { createLogger } from '../../src/config/logger.js';
import type { Database } from '../../src/database/client.js';
import { chunks } from '../../src/database/schema/index.js';
import { HandlerRegistry, type JobHandler } from '../../src/jobs/index.js';
import type { HostResolver } from '../../src/lib/ssrf-guard.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { createWorkerExtractor } from '../../src/modules/documents/extraction/worker-extractor.js';
import {
  DOCUMENT_INGEST_HANDLER_OPTIONS,
  type PageFetcher,
} from '../../src/modules/documents/index.js';
import {
  createOrganizationPurgeHandler,
  ORGANIZATION_PURGE_JOB,
} from '../../src/modules/organizations/index.js';
import {
  createStorageDeleteHandler,
  MemoryStorage,
  STORAGE_DELETE_JOB,
} from '../../src/storage/index.js';
import {
  acceptedDocumentId,
  uploadDocument,
  type RequestActor,
} from '../../test/helpers/document-requests.js';
import { buildIngestionDeps } from '../../test/helpers/ingestion-harness.js';
import { signUp } from '../../test/helpers/signup.js';
import { startSocketServerOn } from '../../test/helpers/socket-harness.js';
import { readablePdfFixture } from '../../test/helpers/upload-files.js';
import { createPgTestDb } from './pg-test-db.js';
import { buildWorker, drain } from './worker-harness.js';

export const KNOWLEDGE_BASE_TIMEOUT_MS = 60_000;

const POOL_SIZE = 6;

export interface KnowledgeBaseOptions {
  fetchPage?: PageFetcher;
  urlResolver?: HostResolver;
}

const openKnowledgeBase = async ({ fetchPage, urlResolver }: KnowledgeBaseOptions = {}) => {
  const pg = await createPgTestDb();
  const db = pg.connect(POOL_SIZE);
  const storage = new MemoryStorage();
  const llm = new FakeLlmProvider();
  const server = await startSocketServerOn(db, undefined, {
    storage,
    ...(urlResolver === undefined ? {} : { urlResolver }),
  });
  const { handler: ingest } = buildIngestionDeps(
    db,
    {
      llm,
      extractor: createWorkerExtractor(),
      realtime: server.hub,
      ...(fetchPage === undefined ? {} : { fetchPage }),
    },
    storage,
  );

  const registryWith = (ingestion: JobHandler = ingest) =>
    new HandlerRegistry()
      .register(DOCUMENT_INGEST_JOB.type, ingestion, DOCUMENT_INGEST_HANDLER_OPTIONS)
      .register(STORAGE_DELETE_JOB, createStorageDeleteHandler(storage))
      .register(
        ORGANIZATION_PURGE_JOB,
        createOrganizationPurgeHandler(db, storage, createLogger({ level: 'silent' })),
      );

  const drainJobs = () => drain(buildWorker(db, registryWith()));

  const close = async () => {
    await server.close();
    await pg.close();
  };

  return {
    db,
    storage,
    llm,
    server,
    app: server.app,
    ingest,
    registryWith,
    drainJobs,
    connect: pg.connect,
    close,
  };
};

export type KnowledgeBase = Awaited<ReturnType<typeof openKnowledgeBase>>;

export const useKnowledgeBase = () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });
  return async (options: KnowledgeBaseOptions = {}): Promise<KnowledgeBase> => {
    const knowledgeBase = await openKnowledgeBase(options);
    closers.push(knowledgeBase.close);
    return knowledgeBase;
  };
};

export const registerOwner = async (app: Express) => {
  const created = await signUp(app);
  return {
    cookie: created.cookie,
    organizationId: created.body.organization.id,
    organizationName: created.body.organization.name,
    userId: created.body.user.id,
  };
};

export const chunksOf = (db: Database, documentId: string) =>
  db.select().from(chunks).where(eq(chunks.documentId, documentId)).orderBy(asc(chunks.position));

export const refundText = (marker: string) =>
  `Refund policy ${marker}: refunds are issued within fourteen days of the request.`;

export const uploadRefundPdf = async (knowledgeBase: KnowledgeBase, owner: RequestActor) =>
  acceptedDocumentId(
    await uploadDocument(knowledgeBase.app, owner, readablePdfFixture(refundText(uuidv7()))),
  );
