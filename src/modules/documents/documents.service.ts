import type { Logger } from 'pino';
import { v7 as uuidv7 } from 'uuid';
import { DOCUMENT_INGEST_JOB } from '../../config/documents.js';
import { limitsFor } from '../../config/plans.js';
import type { Database } from '../../database/client.js';
import { bumpKbVersion } from '../../database/kb-version.js';
import { lockOrganization } from '../../database/locks.js';
import type { DocumentSourceType, Organization, Plan } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { hashContent } from '../../lib/content-hash.js';
import {
  assertWithinKindLimit,
  detectFileKind,
  fileTypeNotAllowedError,
} from '../../lib/file-signature.js';
import { messages } from '../../lib/messages.js';
import type { UploadedFile } from '../../lib/multipart-upload.js';
import {
  decodeCursor,
  decodePositionCursor,
  encodePositionCursor,
  toPage,
} from '../../lib/pagination.js';
import { resolvePublicAddresses, systemResolver, type HostResolver } from '../../lib/ssrf-guard.js';
import { UrlBlockedError, UrlUnreachableError } from '../../lib/url-errors.js';
import { enqueue } from '../../jobs/enqueue.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import { documentKey, type ObjectStorage } from '../../storage/index.js';
import { STORAGE_DELETE_JOB } from '../../storage/storage-delete.job.js';
import type { AuditService } from '../audit/index.js';
import { assertWithinPlanLimits } from './document-limits.js';
import { publishDocumentQueued } from './document-status.js';
import { isReplaceableSource, replacementKindAllowed } from './document-families.js';
import { documentTitleFrom, urlTitleFrom } from './document-title.js';
import { normalizeDocumentUrl, urlContentHash } from './document-url.js';
import { documentsMessages } from './documents.messages.js';
import {
  toDocumentResponse,
  type ChunkListQuery,
  type DocumentChunkListResponse,
  type DocumentListQuery,
  type DocumentListResponse,
  type DocumentResponse,
  type DocumentActor,
  type DocumentUsageResponse,
  type UpdateDocumentBody,
} from './documents.model.js';
import {
  deleteDocument,
  findDocument,
  findDocumentIdByHash,
  insertDocument,
  listDocumentChunks,
  listDocuments,
  replaceDocumentFile,
  requeueDocument,
  sumDocumentTotals,
  updateDocument,
} from './documents.repository.js';
import { parseFaqCsv } from './extraction/faq-csv.js';

export interface DocumentsServiceDeps {
  db: Database;
  clock: Clock;
  storage: ObjectStorage;
  audit: AuditService;
  logger: Logger;
  urlResolver?: HostResolver;
  realtime?: RealtimeHub;
}

export interface UploadActor {
  userId: string;
  organization: Pick<Organization, 'id' | 'plan'>;
  ip: string | undefined;
}

interface QueuedSource {
  title: string;
  sourceType: DocumentSourceType;
  sourceUrl?: string;
  contentHash: string;
  content?: Buffer;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const duplicateOf = (documentId: string | undefined) =>
  new AppError(409, 'DOCUMENT_DUPLICATE', documentsMessages.DOCUMENT_DUPLICATE, { documentId });

const urlBlocked = () => new AppError(400, 'URL_BLOCKED', documentsMessages.URL_BLOCKED);

const fileSource = (
  { fileName, content }: UploadedFile,
  sourceType: DocumentSourceType,
): QueuedSource => ({
  title: documentTitleFrom(fileName),
  sourceType,
  contentHash: hashContent(content),
  content,
});

const acceptedUrl = async (input: string, resolver: HostResolver): Promise<URL> => {
  try {
    const url = normalizeDocumentUrl(input);
    await resolvePublicAddresses(url, resolver).catch((error: unknown) => {
      if (!(error instanceof UrlUnreachableError)) throw error;
    });
    return url;
  } catch (error) {
    throw error instanceof UrlBlockedError ? urlBlocked() : error;
  }
};

export const createDocumentsService = ({
  db,
  clock,
  storage,
  audit,
  logger,
  urlResolver = systemResolver,
  realtime = noopRealtimeHub,
}: DocumentsServiceDeps) => {
  const list = async (
    organizationId: string,
    { q, cursor, limit }: DocumentListQuery,
  ): Promise<DocumentListResponse> => {
    const rows = await listDocuments(db, organizationId, {
      title: q,
      cursor: cursor === undefined ? undefined : decodeCursor(cursor),
      limit,
    });
    const page = toPage(rows, limit, ({ document }) => ({
      createdAt: document.createdAt,
      id: document.id,
    }));
    return { items: page.items.map(toDocumentResponse), nextCursor: page.nextCursor };
  };

  const usage = async (organizationId: string, plan: Plan): Promise<DocumentUsageResponse> => {
    const totals = await sumDocumentTotals(db, organizationId);
    const limits = limitsFor(plan);
    return {
      documents: { used: totals.documents, limit: limits.documents },
      storageBytes: { used: totals.storageBytes, limit: limits.storageBytes },
      chunks: { used: totals.chunks, limit: limits.chunks },
    };
  };

  const get = async (organizationId: string, documentId: string): Promise<DocumentResponse> => {
    const record = await findDocument(db, organizationId, documentId);
    if (!record) throw notFound();
    return toDocumentResponse(record);
  };

  const listChunks = async (
    organizationId: string,
    documentId: string,
    { cursor, limit }: ChunkListQuery,
  ): Promise<DocumentChunkListResponse> => {
    const record = await findDocument(db, organizationId, documentId);
    if (!record) throw notFound();
    const rows = await listDocumentChunks(
      db,
      organizationId,
      documentId,
      record.document.version,
      cursor === undefined ? undefined : decodePositionCursor(cursor),
      limit,
    );
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: rows.length > limit && last ? encodePositionCursor(last.position) : null,
    };
  };

  const update = async (
    organizationId: string,
    documentId: string,
    changes: UpdateDocumentBody,
  ): Promise<DocumentResponse> =>
    db.transaction(async (tx) => {
      const before = await findDocument(tx, organizationId, documentId);
      if (!before) throw notFound();
      const activationChanged =
        changes.isActive !== undefined && changes.isActive !== before.document.isActive;
      if (!(await updateDocument(tx, organizationId, documentId, changes, clock()))) {
        throw notFound();
      }
      if (activationChanged) await bumpKbVersion(tx, organizationId);
      const after = await findDocument(tx, organizationId, documentId);
      if (!after) throw notFound();
      return toDocumentResponse(after);
    });

  const discardObject = async (storageKey: string): Promise<void> => {
    try {
      await storage.delete(storageKey);
    } catch {
      logger.warn({ storageKey }, 'could not delete an object after a failed upload');
    }
  };

  const insertQueuedDocument = async (
    { userId, organization, ip }: UploadActor,
    { title, sourceType, sourceUrl, contentHash, content }: QueuedSource,
  ): Promise<DocumentResponse> => {
    const sizeBytes = content?.byteLength ?? 0;
    const documentId = uuidv7();
    const storageKey = documentKey(organization.id, documentId);
    const now = clock();
    const progress = { stored: false };

    try {
      return await db.transaction(async (tx) => {
        await lockOrganization(tx, organization.id);
        const existingId = await findDocumentIdByHash(tx, organization.id, contentHash);
        if (existingId !== undefined) throw duplicateOf(existingId);
        await assertWithinPlanLimits(tx, organization, {
          addedDocuments: 1,
          addedBytes: sizeBytes,
        });
        if (content !== undefined) {
          await storage.put(storageKey, content);
          progress.stored = true;
        }
        const inserted = await insertDocument(tx, organization.id, {
          id: documentId,
          title,
          sourceType,
          sourceUrl: sourceUrl ?? null,
          storageKey,
          sizeBytes,
          contentHash,
          revision: 1,
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
        });
        if (!inserted) {
          throw duplicateOf(await findDocumentIdByHash(tx, organization.id, contentHash));
        }
        await enqueue(tx, {
          type: DOCUMENT_INGEST_JOB.type,
          payload: { documentId, revision: 1 },
          maxAttempts: DOCUMENT_INGEST_JOB.maxAttempts,
        });
        await audit.record(tx, {
          organizationId: organization.id,
          type: 'document.created',
          actorUserId: userId,
          targetType: 'document',
          targetId: documentId,
          metadata: { title, sourceType, sizeBytes },
          ...(ip === undefined ? {} : { ip }),
        });
        const record = await findDocument(tx, organization.id, documentId);
        if (!record) throw new AppError(500, 'INTERNAL_ERROR', messages.INTERNAL_ERROR);
        return toDocumentResponse(record);
      });
    } catch (error) {
      if (progress.stored) await discardObject(storageKey);
      throw error;
    }
  };

  const createQueuedDocument = async (
    actor: UploadActor,
    source: QueuedSource,
  ): Promise<DocumentResponse> => {
    const created = await insertQueuedDocument(actor, source);
    publishDocumentQueued(realtime, actor.organization.id, created.id);
    return created;
  };

  const upload = (actor: UploadActor, file: UploadedFile): Promise<DocumentResponse> => {
    const detection = detectFileKind(file.content, file.fileName);
    if (!detection.ok) throw fileTypeNotAllowedError(detection.reason);
    assertWithinKindLimit(detection.kind, file.content.byteLength);
    return createQueuedDocument(actor, fileSource(file, detection.kind));
  };

  const importFaqCsv = (actor: UploadActor, file: UploadedFile): Promise<DocumentResponse> => {
    const detection = detectFileKind(file.content, file.fileName);
    if (!detection.ok || (detection.kind !== 'txt' && detection.kind !== 'md')) {
      throw fileTypeNotAllowedError(detection.ok ? 'unknown_signature' : detection.reason);
    }
    const parsed = parseFaqCsv(file.content);
    if ('errors' in parsed) {
      throw new AppError(400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED, {
        rows: parsed.errors,
        errorCount: parsed.errorCount,
      });
    }
    return createQueuedDocument(actor, fileSource(file, 'csv'));
  };

  const importUrl = async (actor: UploadActor, input: string): Promise<DocumentResponse> => {
    const url = await acceptedUrl(input, urlResolver);
    return createQueuedDocument(actor, {
      title: urlTitleFrom(url),
      sourceType: 'url',
      sourceUrl: url.href,
      contentHash: urlContentHash(url),
    });
  };

  const remove = async (actor: DocumentActor, documentId: string): Promise<void> =>
    db.transaction(async (tx) => {
      const removed = await deleteDocument(tx, actor.organizationId, documentId);
      if (!removed) throw notFound();
      await bumpKbVersion(tx, actor.organizationId);
      await audit.record(tx, {
        organizationId: actor.organizationId,
        type: 'document.deleted',
        actorUserId: actor.userId,
        targetType: 'document',
        targetId: removed.id,
        metadata: {
          title: removed.title,
          sourceType: removed.sourceType,
          sizeBytes: removed.sizeBytes,
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      if (removed.storageKey !== null) {
        await enqueue(tx, { type: STORAGE_DELETE_JOB, payload: { key: removed.storageKey } });
      }
    });

  const reprocess = async (actor: DocumentActor, documentId: string): Promise<DocumentResponse> => {
    const reprocessed = await db.transaction(async (tx) => {
      const before = await findDocument(tx, actor.organizationId, documentId);
      if (!before) throw notFound();
      const { status, sourceType } = before.document;
      const allowed = status === 'failed' || (status === 'ready' && sourceType === 'url');
      const revision = allowed
        ? await requeueDocument(tx, actor.organizationId, documentId, status, clock())
        : undefined;
      if (revision === undefined) {
        throw new AppError(400, 'INVALID_TRANSITION', documentsMessages.INVALID_TRANSITION);
      }
      await enqueue(tx, {
        type: DOCUMENT_INGEST_JOB.type,
        payload: { documentId, revision },
        maxAttempts: DOCUMENT_INGEST_JOB.maxAttempts,
      });
      const after = await findDocument(tx, actor.organizationId, documentId);
      if (!after) throw notFound();
      return toDocumentResponse(after);
    });
    publishDocumentQueued(realtime, actor.organizationId, documentId);
    return reprocessed;
  };

  const replaceFile = async (
    { userId, organization, ip }: UploadActor,
    documentId: string,
    file: UploadedFile,
  ): Promise<DocumentResponse> => {
    const detection = detectFileKind(file.content, file.fileName);
    if (!detection.ok) throw fileTypeNotAllowedError(detection.reason);
    const sizeBytes = file.content.byteLength;
    assertWithinKindLimit(detection.kind, sizeBytes);
    const contentHash = hashContent(file.content);
    const now = clock();

    const replaced = await db.transaction(async (tx) => {
      await lockOrganization(tx, organization.id);
      const current = await findDocument(tx, organization.id, documentId);
      if (!current) throw notFound();
      const { document } = current;
      if (!isReplaceableSource(document.sourceType)) {
        throw new AppError(400, 'INVALID_TRANSITION', documentsMessages.INVALID_TRANSITION);
      }
      if (!replacementKindAllowed(document.sourceType, detection.kind)) {
        throw fileTypeNotAllowedError('family_mismatch');
      }
      const existingId = await findDocumentIdByHash(tx, organization.id, contentHash);
      if (existingId !== undefined) throw duplicateOf(existingId);
      await assertWithinPlanLimits(tx, organization, {
        addedDocuments: 0,
        addedBytes: sizeBytes - document.sizeBytes,
      });
      const revision = await replaceDocumentFile(tx, organization.id, documentId, {
        sizeBytes,
        contentHash,
        sourceType: detection.kind,
        updatedAt: now,
      });
      if (revision === undefined) throw notFound();
      await enqueue(tx, {
        type: DOCUMENT_INGEST_JOB.type,
        payload: { documentId, revision },
        maxAttempts: DOCUMENT_INGEST_JOB.maxAttempts,
      });
      await audit.record(tx, {
        organizationId: organization.id,
        type: 'document.replaced',
        actorUserId: userId,
        targetType: 'document',
        targetId: documentId,
        metadata: {
          title: document.title,
          sourceType: detection.kind,
          sizeBytes,
          previousSizeBytes: document.sizeBytes,
        },
        ...(ip === undefined ? {} : { ip }),
      });
      await storage.put(documentKey(organization.id, documentId), file.content);
      const record = await findDocument(tx, organization.id, documentId);
      if (!record) throw new AppError(500, 'INTERNAL_ERROR', messages.INTERNAL_ERROR);
      return toDocumentResponse(record);
    });
    publishDocumentQueued(realtime, organization.id, documentId);
    return replaced;
  };

  return {
    list,
    usage,
    get,
    listChunks,
    update,
    upload,
    importFaqCsv,
    importUrl,
    remove,
    reprocess,
    replaceFile,
  };
};

export type DocumentsService = ReturnType<typeof createDocumentsService>;
