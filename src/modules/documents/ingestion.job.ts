import { setTimeout as delay } from 'node:timers/promises';
import type { Logger } from 'pino';
import { DOCUMENT_INGEST_JOB, EMBEDDING } from '../../config/documents.js';
import { limitsFor } from '../../config/plans.js';
import type { Database } from '../../database/client.js';
import type { DocumentErrorCode } from '../../database/schema/index.js';
import { RetryLaterError, type HandlerOptions, type JobHandler } from '../../jobs/index.js';
import type { Clock } from '../../lib/clock.js';
import type { FetchedPage } from '../../lib/safe-fetch.js';
import {
  ResponseTooLargeError,
  UrlBlockedError,
  UrlUnreachableError,
} from '../../lib/url-errors.js';
import { z } from '../../lib/zod.js';
import { nextUtcMidnight, reservePlatformCalls } from '../../llm/platform-guard.js';
import { LlmRateLimitError } from '../../llm/errors.js';
import type { LlmProvider } from '../../llm/types.js';
import type { RealtimeHub } from '../../sockets/index.js';
import type { ObjectStorage } from '../../storage/index.js';
import { noopWebhookEventsPort, type WebhookEventsPort } from '../webhooks/index.js';
import { createDocumentWebhooks } from './document-webhooks.js';
import { chunkBlocks, faqChunk, type Chunk } from '../retrieval/chunking.js';
import { publishDocumentStatus } from './document-status.js';
import { sumDocumentTotals } from './documents.repository.js';
import { ExtractionError } from './extraction/errors.js';
import type { FaqPair } from './extraction/faq-csv.js';
import type { TextExtractor } from './extraction/text-extractor.js';
import {
  findIngestionDocument,
  findLiveEmbeddings,
  listFaqPairs,
  recordFetchedPage,
  setIngestionState,
  swapDocumentVersion,
  type IngestionDocument,
  type IngestionRun,
  type IngestionState,
} from './ingestion.repository.js';

export type PageFetcher = (url: string) => Promise<FetchedPage>;

export interface DocumentIngestionDeps {
  db: Database;
  storage: ObjectStorage;
  llm: LlmProvider;
  extractor: TextExtractor;
  fetchPage: PageFetcher;
  realtime: RealtimeHub;
  clock: Clock;
  logger: Logger;
  embedDailyLimit: number;
  webhooks?: WebhookEventsPort;
  batchSize?: number;
  sleep?: (ms: number) => Promise<void>;
}

export const DOCUMENT_INGEST_HANDLER_OPTIONS: HandlerOptions = {
  retryDelaysMs: DOCUMENT_INGEST_JOB.retryDelaysMs,
};

const IngestPayloadSchema = z.object({
  documentId: z.uuid(),
  revision: z.number().int().positive(),
  reembed: z.boolean().default(false),
});

class IngestionFailure extends Error {
  constructor(readonly code: DocumentErrorCode) {
    super(code);
    this.name = 'IngestionFailure';
  }
}

const permanentFailureCode = (error: unknown): DocumentErrorCode | undefined => {
  if (error instanceof ExtractionError || error instanceof IngestionFailure) return error.code;
  if (error instanceof UrlBlockedError) return 'URL_BLOCKED';
  if (error instanceof ResponseTooLargeError) return 'DOCUMENT_TOO_LARGE';
  return undefined;
};

const finalFailureCode = (error: unknown): DocumentErrorCode =>
  error instanceof UrlUnreachableError ? 'URL_UNREACHABLE' : 'PROCESSING_FAILED';

const progressStep = (done: number, total: number): number => {
  const step = EMBEDDING.progressStepPercent;
  return Math.min(Math.floor((done * 100) / total / step) * step, 100 - step);
};

const rateLimitWaitMs = (error: LlmRateLimitError): number =>
  Math.min(error.retryAfterMs ?? EMBEDDING.defaultRateLimitWaitMs, EMBEDDING.maxRateLimitWaitMs);

const faqChunks = (pairs: readonly FaqPair[]): Chunk[] =>
  pairs.map((pair, position) => ({ ...faqChunk(pair.question, pair.answer), position }));

const errorNameOf = (error: unknown): string => (error instanceof Error ? error.name : 'Error');

export const createDocumentIngestionHandler = ({
  db,
  storage,
  llm,
  extractor,
  fetchPage,
  realtime,
  clock,
  logger,
  embedDailyLimit,
  webhooks = noopWebhookEventsPort,
  batchSize = EMBEDDING.batchSize,
  sleep = (ms) => delay(ms),
}: DocumentIngestionDeps): JobHandler => {
  const documentWebhooks = createDocumentWebhooks({ db, webhooks });

  const changeState = async (run: IngestionRun, state: IngestionState): Promise<boolean> => {
    const changed = await setIngestionState(db, run, state, clock());
    if (changed) {
      const payload = { documentId: run.documentId, ...state };
      publishDocumentStatus(realtime, run.organizationId, payload);
    }
    return changed;
  };

  const fail = async (run: IngestionRun, errorCode: DocumentErrorCode): Promise<boolean> => {
    const changed = await changeState(run, { status: 'failed', progress: 0, errorCode });
    if (changed) await documentWebhooks.failed(run, errorCode);
    return changed;
  };

  const assertWithinPlanTotal = async (
    document: IngestionDocument,
    resource: 'chunks' | 'storageBytes',
    previous: number,
    next: number,
  ): Promise<void> => {
    const totals = await sumDocumentTotals(db, document.organizationId);
    if (totals[resource] - previous + next > limitsFor(document.plan)[resource]) {
      throw new IngestionFailure('PLAN_LIMIT_REACHED');
    }
  };

  const loadPageChunks = async (
    run: IngestionRun,
    document: IngestionDocument,
    storageKey: string,
  ): Promise<Chunk[]> => {
    if (document.sourceUrl === null) throw new IngestionFailure('PROCESSING_FAILED');
    const page = await fetchPage(document.sourceUrl);
    const sizeBytes = page.bytes.byteLength;
    await assertWithinPlanTotal(document, 'storageBytes', document.sizeBytes, sizeBytes);
    await storage.put(storageKey, Buffer.from(page.bytes));
    await recordFetchedPage(db, run, { sizeBytes }, clock());
    const content = await extractor.extract('html', page.bytes);
    if (!('blocks' in content)) throw new IngestionFailure('PROCESSING_FAILED');
    if (content.title !== undefined && document.version === 0) {
      await recordFetchedPage(db, run, { title: content.title }, clock());
    }
    return chunkBlocks(content.blocks);
  };

  const loadChunks = async (run: IngestionRun, document: IngestionDocument): Promise<Chunk[]> => {
    if (document.sourceType === 'faq') {
      return faqChunks(await listFaqPairs(db, document.organizationId, document.id));
    }
    if (document.storageKey === null) throw new IngestionFailure('PROCESSING_FAILED');
    if (document.sourceType === 'url') return loadPageChunks(run, document, document.storageKey);
    const bytes = await storage.get(document.storageKey);
    if (bytes === undefined) {
      throw new Error('the stored document object is missing');
    }
    const content = await extractor.extract(document.sourceType, bytes);
    if ('blocks' in content) return chunkBlocks(content.blocks);
    if ('errors' in content) throw new IngestionFailure('PROCESSING_FAILED');
    return faqChunks(content.pairs);
  };

  const embedBatch = async (texts: string[]): Promise<number[][]> => {
    for (let waits = 0; ; waits += 1) {
      try {
        const vectors = await llm.embed(texts, { purpose: 'document' });
        if (vectors.length !== texts.length) {
          throw new Error('the embedding provider returned a different number of vectors');
        }
        return vectors;
      } catch (error) {
        if (!(error instanceof LlmRateLimitError)) throw error;
        const waitMs = rateLimitWaitMs(error);
        if (waits >= EMBEDDING.maxRateLimitWaits) throw new RetryLaterError(waitMs);
        await sleep(waitMs);
      }
    }
  };

  const embedPending = async (
    run: IngestionRun,
    extendLease: () => Promise<boolean>,
    pending: readonly string[],
    vectors: Map<string, number[]>,
  ): Promise<void> => {
    let published = 0;
    for (let start = 0; start < pending.length; start += batchSize) {
      if (start > 0) await extendLease();
      const batch = pending.slice(start, start + batchSize);
      const now = clock();
      if (!(await reservePlatformCalls(db, 'embedCalls', batch.length, now, embedDailyLimit))) {
        throw new RetryLaterError(nextUtcMidnight(now).getTime() - now.getTime());
      }
      const embedded = await embedBatch(batch);
      batch.forEach((text, index) => {
        const vector = embedded[index];
        if (vector !== undefined) vectors.set(text, vector);
      });
      const progress = progressStep(start + batch.length, pending.length);
      if (progress > published) {
        published = progress;
        await changeState(run, { status: 'processing', progress, errorCode: null });
      }
    }
  };

  const ingest = async (
    run: IngestionRun,
    document: IngestionDocument,
    extendLease: () => Promise<boolean>,
    reembed: boolean,
  ): Promise<void> => {
    const built = await loadChunks(run, document);
    await assertWithinPlanTotal(document, 'chunks', document.chunkCount, built.length);
    const vectors =
      document.version > 0 && !reembed
        ? await findLiveEmbeddings(db, document.organizationId, document.id, document.version)
        : new Map<string, number[]>();
    const pending = [...new Set(built.map((chunk) => chunk.content))].filter(
      (content) => !vectors.has(content),
    );
    await embedPending(run, extendLease, pending, vectors);
    const entries = built.map((chunk) => {
      const embedding = vectors.get(chunk.content);
      if (embedding === undefined) throw new Error('a chunk has no embedding');
      return { ...chunk, embedding };
    });
    if (!(await swapDocumentVersion(db, run, entries, clock()))) {
      logger.info({ documentId: run.documentId, revision: run.revision }, 'stale run discarded');
      return;
    }
    publishDocumentStatus(realtime, run.organizationId, {
      documentId: run.documentId,
      status: 'ready',
      progress: 100,
      errorCode: null,
    });
    await documentWebhooks.ready(run);
    logger.info(
      {
        documentId: document.id,
        organizationId: document.organizationId,
        revision: run.revision,
        sizeBytes: document.sizeBytes,
        chunkCount: entries.length,
        embeddedCount: pending.length,
      },
      'document ingested',
    );
  };

  return async (job) => {
    const { documentId, revision, reembed } = IngestPayloadSchema.parse(job.payload);
    const document = await findIngestionDocument(db, documentId);
    if (document === undefined || document.revision !== revision || document.version === revision) {
      logger.info({ documentId, revision }, 'ingestion skipped for a stale revision');
      return;
    }
    const run: IngestionRun = { organizationId: document.organizationId, documentId, revision };
    if (!(await changeState(run, { status: 'processing', progress: 0, errorCode: null }))) {
      return;
    }
    try {
      await ingest(run, document, job.extendLease, reembed);
    } catch (error) {
      if (error instanceof RetryLaterError) {
        await changeState(run, { status: 'queued', progress: 0, errorCode: null });
        logger.info({ documentId, revision, delayMs: error.delayMs }, 'ingestion rescheduled');
        throw error;
      }
      const code = permanentFailureCode(error);
      if (code !== undefined) {
        await fail(run, code);
        logger.warn({ documentId, revision, errorCode: code }, 'ingestion failed');
        return;
      }
      logger.warn(
        { documentId, revision, attempt: job.attempt, errorName: errorNameOf(error) },
        'ingestion attempt failed',
      );
      if (job.isFinalAttempt) await fail(run, finalFailureCode(error));
      throw error;
    }
  };
};
