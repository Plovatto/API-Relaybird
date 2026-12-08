import { limitsFor } from '../../config/plans.js';
import type { Database } from '../../database/client.js';
import { bumpKbVersion } from '../../database/kb-version.js';
import type { Plan } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import {
  decodeCursor,
  decodePositionCursor,
  encodePositionCursor,
  toPage,
} from '../../lib/pagination.js';
import {
  toDocumentResponse,
  type ChunkListQuery,
  type DocumentChunkListResponse,
  type DocumentListQuery,
  type DocumentListResponse,
  type DocumentResponse,
  type DocumentUsageResponse,
  type UpdateDocumentBody,
} from './documents.model.js';
import {
  findDocument,
  listDocumentChunks,
  listDocuments,
  sumDocumentTotals,
  updateDocument,
} from './documents.repository.js';

export interface DocumentsServiceDeps {
  db: Database;
  clock: Clock;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

export const createDocumentsService = ({ db, clock }: DocumentsServiceDeps) => {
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

  return { list, usage, get, listChunks, update };
};

export type DocumentsService = ReturnType<typeof createDocumentsService>;
