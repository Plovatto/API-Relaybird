import { v7 as uuidv7 } from 'uuid';
import { DOCUMENT_INGEST_JOB, FAQ_LIMITS, MANUAL_FAQ_TITLE } from '../../config/documents.js';
import type { Database } from '../../database/client.js';
import { bumpKbVersion } from '../../database/kb-version.js';
import { lockOrganization } from '../../database/locks.js';
import type { Organization } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { decodePositionCursor, encodePositionCursor } from '../../lib/pagination.js';
import { enqueue } from '../../jobs/enqueue.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AuditService } from '../audit/index.js';
import { assertWithinPlanLimits, planLimitReached } from '../documents/document-limits.js';
import { publishDocumentQueued } from '../documents/document-status.js';
import {
  faqChunkContent,
  toFaqEntryResponse,
  type CreateFaqEntryBody,
  type FaqEntryResponse,
  type FaqListQuery,
  type FaqListResponse,
  type UpdateFaqEntryBody,
} from './faq.model.js';
import {
  deleteFaqChunks,
  deleteFaqEntry,
  findFaqDocument,
  findFaqEntry,
  insertFaqDocument,
  insertFaqEntry,
  listFaqEntries,
  queueFaqRevision,
  reduceChunkCount,
  summarizeFaqEntries,
  updateFaqEntry,
} from './faq.repository.js';

export interface FaqServiceDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  realtime?: RealtimeHub;
}

export interface FaqActor {
  userId: string;
  organization: Pick<Organization, 'id' | 'plan'>;
  ip: string | undefined;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

export const createFaqService = ({
  db,
  clock,
  audit,
  realtime = noopRealtimeHub,
}: FaqServiceDeps) => {
  const enqueueIngestion = async (
    tx: Database,
    organizationId: string,
    documentId: string,
  ): Promise<void> => {
    const revision = await queueFaqRevision(tx, organizationId, documentId, clock());
    await enqueue(tx, {
      type: DOCUMENT_INGEST_JOB.type,
      payload: { documentId, revision },
      maxAttempts: DOCUMENT_INGEST_JOB.maxAttempts,
    });
  };

  const list = async (
    organizationId: string,
    { cursor, limit }: FaqListQuery,
  ): Promise<FaqListResponse> => {
    const rows = await listFaqEntries(
      db,
      organizationId,
      cursor === undefined ? undefined : decodePositionCursor(cursor),
      limit,
    );
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items: items.map(toFaqEntryResponse),
      nextCursor: rows.length > limit && last ? encodePositionCursor(last.position) : null,
    };
  };

  const ensureFaqDocument = async (
    tx: Database,
    { userId, organization, ip }: FaqActor,
  ): Promise<string> => {
    const existing = await findFaqDocument(tx, organization.id);
    if (existing) return existing.id;
    await assertWithinPlanLimits(tx, organization, { addedDocuments: 1, addedBytes: 0 });
    const documentId = uuidv7();
    const now = clock();
    await insertFaqDocument(tx, organization.id, {
      id: documentId,
      title: MANUAL_FAQ_TITLE,
      sourceType: 'faq',
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    });
    await audit.record(tx, {
      organizationId: organization.id,
      type: 'document.created',
      actorUserId: userId,
      targetType: 'document',
      targetId: documentId,
      metadata: { title: MANUAL_FAQ_TITLE, sourceType: 'faq', sizeBytes: 0 },
      ...(ip === undefined ? {} : { ip }),
    });
    return documentId;
  };

  const create = async (
    actor: FaqActor,
    { question, answer }: CreateFaqEntryBody,
  ): Promise<FaqEntryResponse> => {
    const created = await db.transaction(async (tx) => {
      const { organization } = actor;
      await lockOrganization(tx, organization.id);
      const summary = await summarizeFaqEntries(tx, organization.id);
      if (summary.count >= FAQ_LIMITS.maxEntries) {
        throw planLimitReached('faqEntries', FAQ_LIMITS.maxEntries, summary.count);
      }
      const documentId = await ensureFaqDocument(tx, actor);
      const now = clock();
      const entry = await insertFaqEntry(tx, organization.id, {
        id: uuidv7(),
        documentId,
        question,
        answer,
        position: summary.lastPosition + 1,
        createdAt: now,
        updatedAt: now,
      });
      await enqueueIngestion(tx, organization.id, documentId);
      return { documentId, entry: toFaqEntryResponse(entry) };
    });
    publishDocumentQueued(realtime, actor.organization.id, created.documentId);
    return created.entry;
  };

  const update = async (
    organizationId: string,
    entryId: string,
    changes: UpdateFaqEntryBody,
  ): Promise<FaqEntryResponse> => {
    const updated = await db.transaction(async (tx) => {
      await lockOrganization(tx, organizationId);
      const entry = await updateFaqEntry(tx, organizationId, entryId, changes, clock());
      if (!entry) throw notFound();
      await enqueueIngestion(tx, organizationId, entry.documentId);
      return { documentId: entry.documentId, entry: toFaqEntryResponse(entry) };
    });
    publishDocumentQueued(realtime, organizationId, updated.documentId);
    return updated.entry;
  };

  const remove = async (organizationId: string, entryId: string): Promise<void> => {
    const documentId = await db.transaction(async (tx) => {
      await lockOrganization(tx, organizationId);
      const entry = await findFaqEntry(tx, organizationId, entryId);
      const document = entry ? await findFaqDocument(tx, organizationId) : undefined;
      if (!entry || !document) throw notFound();
      await deleteFaqEntry(tx, organizationId, entryId);
      const removedChunks = await deleteFaqChunks(
        tx,
        organizationId,
        document.id,
        faqChunkContent(entry),
        document.version,
      );
      await reduceChunkCount(tx, organizationId, document.id, removedChunks);
      await bumpKbVersion(tx, organizationId);
      await enqueueIngestion(tx, organizationId, document.id);
      return document.id;
    });
    publishDocumentQueued(realtime, organizationId, documentId);
  };

  return { list, create, update, remove };
};

export type FaqService = ReturnType<typeof createFaqService>;
