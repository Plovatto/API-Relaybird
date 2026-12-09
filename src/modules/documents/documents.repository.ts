import { and, asc, desc, eq, gt, ilike, lt, or, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  chunks,
  citations,
  documents,
  users,
  type Document,
  type DocumentSourceType,
  type DocumentStatus,
  type NewDocument,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { DocumentRecord, DocumentTotals } from './documents.model.js';

export interface DocumentFilters {
  title?: string | undefined;
  cursor?: { createdAt: Date; id: string } | undefined;
  limit: number;
}

export interface DocumentChunkRow {
  id: string;
  position: number;
  content: string;
  tokenCount: number;
}

export interface DocumentChanges {
  title?: string | undefined;
  isActive?: boolean | undefined;
}

const citationTotals = (db: Database, organizationId: string) =>
  db
    .select({
      documentId: citations.documentId,
      total: sql<number>`count(*)::int`.as('total'),
    })
    .from(citations)
    .where(scoped(db, organizationId).within(citations, undefined))
    .groupBy(citations.documentId)
    .as('citation_totals');

const selectRecords = (db: Database, organizationId: string) => {
  const totals = citationTotals(db, organizationId);
  return db
    .select({
      document: documents,
      creatorName: users.name,
      creatorDeletedAt: users.deletedAt,
      citationCount: sql<number>`coalesce(${totals.total}, 0)::int`,
    })
    .from(documents)
    .leftJoin(users, eq(users.id, documents.createdBy))
    .leftJoin(totals, eq(totals.documentId, documents.id));
};

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (match) => `\\${match}`);

export const listDocuments = (
  db: Database,
  organizationId: string,
  { title, cursor, limit }: DocumentFilters,
): Promise<DocumentRecord[]> =>
  selectRecords(db, organizationId)
    .where(
      scoped(db, organizationId).within(
        documents,
        and(
          title ? ilike(documents.title, `%${escapeLike(title)}%`) : undefined,
          cursor
            ? or(
                lt(documents.createdAt, cursor.createdAt),
                and(eq(documents.createdAt, cursor.createdAt), lt(documents.id, cursor.id)),
              )
            : undefined,
        ),
      ),
    )
    .orderBy(desc(documents.createdAt), desc(documents.id))
    .limit(limit + 1);

export const findDocument = async (
  db: Database,
  organizationId: string,
  documentId: string,
): Promise<DocumentRecord | undefined> => {
  const [row] = await selectRecords(db, organizationId)
    .where(scoped(db, organizationId).within(documents, eq(documents.id, documentId)))
    .limit(1);
  return row;
};

export const listDocumentChunks = (
  db: Database,
  organizationId: string,
  documentId: string,
  documentVersion: number,
  afterPosition: number | undefined,
  limit: number,
): Promise<DocumentChunkRow[]> =>
  db
    .select({
      id: chunks.id,
      position: chunks.position,
      content: chunks.content,
      tokenCount: chunks.tokenCount,
    })
    .from(chunks)
    .where(
      scoped(db, organizationId).within(
        chunks,
        and(
          eq(chunks.documentId, documentId),
          eq(chunks.documentVersion, documentVersion),
          afterPosition === undefined ? undefined : gt(chunks.position, afterPosition),
        ),
      ),
    )
    .orderBy(asc(chunks.position))
    .limit(limit + 1);

export const updateDocument = async (
  db: Database,
  organizationId: string,
  documentId: string,
  changes: DocumentChanges,
  now: Date,
): Promise<boolean> => {
  const updated = await scoped(db, organizationId).update(
    documents,
    {
      ...(changes.title === undefined ? {} : { title: changes.title }),
      ...(changes.isActive === undefined ? {} : { isActive: changes.isActive }),
      updatedAt: now,
    },
    eq(documents.id, documentId),
  );
  return updated.length > 0;
};

export const deleteDocument = async (
  db: Database,
  organizationId: string,
  documentId: string,
): Promise<Document | undefined> => {
  const [removed] = await scoped(db, organizationId).remove(
    documents,
    eq(documents.id, documentId),
  );
  return removed;
};

export const requeueDocument = async (
  db: Database,
  organizationId: string,
  documentId: string,
  currentStatus: DocumentStatus,
  now: Date,
): Promise<number | undefined> => {
  const [updated] = await db
    .update(documents)
    .set({
      revision: sql`${documents.revision} + 1`,
      status: 'queued',
      progress: 0,
      errorCode: null,
      updatedAt: now,
    })
    .where(
      scoped(db, organizationId).within(
        documents,
        and(eq(documents.id, documentId), eq(documents.status, currentStatus)),
      ),
    )
    .returning({ revision: documents.revision });
  return updated?.revision;
};

export const sumDocumentTotals = async (
  db: Database,
  organizationId: string,
): Promise<DocumentTotals> => {
  const [row] = await db
    .select({
      documents: sql<number>`count(*)::int`,
      storageBytes: sql<number>`coalesce(sum(${documents.sizeBytes}), 0)::double precision`,
      chunks: sql<number>`coalesce(sum(${documents.chunkCount}), 0)::int`,
    })
    .from(documents)
    .where(scoped(db, organizationId).within(documents, undefined));
  return row ?? { documents: 0, storageBytes: 0, chunks: 0 };
};

export const findDocumentIdByHash = async (
  db: Database,
  organizationId: string,
  contentHash: string,
): Promise<string | undefined> => {
  const [row] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(scoped(db, organizationId).within(documents, eq(documents.contentHash, contentHash)))
    .limit(1);
  return row?.id;
};

export const insertDocument = async (
  db: Database,
  organizationId: string,
  values: Omit<NewDocument, 'organizationId'>,
): Promise<boolean> => {
  const inserted = await db
    .insert(documents)
    .values({ ...values, organizationId })
    .onConflictDoNothing({ target: [documents.organizationId, documents.contentHash] })
    .returning({ id: documents.id });
  return inserted.length > 0;
};

export interface DocumentFileReplacement {
  sizeBytes: number;
  contentHash: string;
  sourceType: DocumentSourceType;
  updatedAt: Date;
}

export const replaceDocumentFile = async (
  db: Database,
  organizationId: string,
  documentId: string,
  { sizeBytes, contentHash, sourceType, updatedAt }: DocumentFileReplacement,
): Promise<number | undefined> => {
  const [row] = await db
    .update(documents)
    .set({
      sizeBytes,
      contentHash,
      sourceType,
      revision: sql`${documents.revision} + 1`,
      status: 'queued',
      progress: 0,
      errorCode: null,
      updatedAt,
    })
    .where(scoped(db, organizationId).within(documents, eq(documents.id, documentId)))
    .returning({ revision: documents.revision });
  return row?.revision;
};
