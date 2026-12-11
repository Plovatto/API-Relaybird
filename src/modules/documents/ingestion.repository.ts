import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import { bumpKbVersion } from '../../database/kb-version.js';
import {
  chunks,
  documents,
  faqEntries,
  organizations,
  type DocumentErrorCode,
  type DocumentSourceType,
  type DocumentStatus,
  type Plan,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { FaqPair } from './extraction/faq-csv.js';

export interface IngestionDocument {
  id: string;
  organizationId: string;
  sourceType: DocumentSourceType;
  sourceUrl: string | null;
  storageKey: string | null;
  sizeBytes: number;
  revision: number;
  version: number;
  chunkCount: number;
  plan: Plan;
}

export interface IngestionRun {
  organizationId: string;
  documentId: string;
  revision: number;
}

export interface IngestionState {
  status: DocumentStatus;
  progress: number;
  errorCode: DocumentErrorCode | null;
}

export interface IngestedChunk {
  content: string;
  tokenCount: number;
  position: number;
  embedding: number[];
}

const inRun = (run: IngestionRun) =>
  and(eq(documents.id, run.documentId), eq(documents.revision, run.revision));

export const findIngestionDocument = async (
  db: Database,
  documentId: string,
): Promise<IngestionDocument | undefined> => {
  const [row] = await db
    .select({
      id: documents.id,
      organizationId: documents.organizationId,
      sourceType: documents.sourceType,
      sourceUrl: documents.sourceUrl,
      storageKey: documents.storageKey,
      sizeBytes: documents.sizeBytes,
      revision: documents.revision,
      version: documents.version,
      chunkCount: documents.chunkCount,
      plan: organizations.plan,
    })
    .from(documents)
    .innerJoin(organizations, eq(organizations.id, documents.organizationId))
    .where(and(eq(documents.id, documentId), isNull(organizations.deletedAt)))
    .limit(1);
  return row;
};

export interface IndexedDocument {
  id: string;
  organizationId: string;
  status: DocumentStatus;
}

export const listIndexedDocuments = (db: Database): Promise<IndexedDocument[]> =>
  db
    .select({
      id: documents.id,
      organizationId: documents.organizationId,
      status: documents.status,
    })
    .from(documents)
    .innerJoin(organizations, eq(organizations.id, documents.organizationId))
    .where(and(gt(documents.version, 0), isNull(organizations.deletedAt)))
    .orderBy(asc(documents.id));

export const setIngestionState = async (
  db: Database,
  run: IngestionRun,
  state: IngestionState,
  now: Date,
): Promise<boolean> => {
  const updated = await scoped(db, run.organizationId).update(
    documents,
    { ...state, updatedAt: now },
    inRun(run),
  );
  return updated.length > 0;
};

interface DocumentEventRow {
  id: string;
  title: string;
  sourceType: DocumentSourceType;
  chunkCount: number;
}

export const findDocumentEventRow = async (
  db: Database,
  organizationId: string,
  documentId: string,
): Promise<DocumentEventRow | undefined> => {
  const [row] = await scoped(db, organizationId).select(documents, eq(documents.id, documentId));
  return row;
};

export interface FetchedPageChanges {
  sizeBytes?: number;
  title?: string;
}

export const recordFetchedPage = async (
  db: Database,
  run: IngestionRun,
  changes: FetchedPageChanges,
  now: Date,
): Promise<void> => {
  const scope = scoped(db, run.organizationId);
  await scope.update(documents, { ...changes, updatedAt: now }, inRun(run));
};

export const listFaqPairs = (
  db: Database,
  organizationId: string,
  documentId: string,
): Promise<FaqPair[]> =>
  db
    .select({ question: faqEntries.question, answer: faqEntries.answer })
    .from(faqEntries)
    .where(scoped(db, organizationId).within(faqEntries, eq(faqEntries.documentId, documentId)))
    .orderBy(asc(faqEntries.position), asc(faqEntries.createdAt), asc(faqEntries.id));

export const findLiveEmbeddings = async (
  db: Database,
  organizationId: string,
  documentId: string,
  version: number,
): Promise<Map<string, number[]>> => {
  const rows = await db
    .select({ content: chunks.content, embedding: chunks.embedding })
    .from(chunks)
    .where(
      scoped(db, organizationId).within(
        chunks,
        and(eq(chunks.documentId, documentId), eq(chunks.documentVersion, version)),
      ),
    );
  return new Map(rows.map((row) => [row.content, row.embedding]));
};

export const swapDocumentVersion = (
  db: Database,
  run: IngestionRun,
  entries: readonly IngestedChunk[],
  now: Date,
): Promise<boolean> =>
  db.transaction(async (tx) => {
    const scope = scoped(tx, run.organizationId);
    const updated = await scope.update(
      documents,
      {
        version: run.revision,
        status: 'ready',
        progress: 100,
        errorCode: null,
        chunkCount: entries.length,
        updatedAt: now,
      },
      inRun(run),
    );
    if (updated.length === 0) return false;
    await scope.remove(chunks, eq(chunks.documentId, run.documentId));
    if (entries.length > 0) {
      await scope.insert(
        chunks,
        entries.map((entry) => ({
          id: uuidv7(),
          documentId: run.documentId,
          documentVersion: run.revision,
          ...entry,
        })),
      );
    }
    await bumpKbVersion(tx, run.organizationId);
    return true;
  });
