import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  chunks,
  documents,
  faqEntries,
  type Document,
  type FaqEntry,
  type NewDocument,
  type NewFaqEntry,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export const findFaqDocument = async (
  db: Database,
  organizationId: string,
): Promise<Document | undefined> => {
  const [row] = await db
    .select()
    .from(documents)
    .where(scoped(db, organizationId).within(documents, eq(documents.sourceType, 'faq')))
    .limit(1);
  return row;
};

export const insertFaqDocument = async (
  db: Database,
  organizationId: string,
  values: Omit<NewDocument, 'organizationId'>,
): Promise<void> => {
  await scoped(db, organizationId).insert(documents, [values]);
};

export const queueFaqRevision = async (
  db: Database,
  organizationId: string,
  documentId: string,
  now: Date,
): Promise<number> => {
  const [row] = await db
    .update(documents)
    .set({
      revision: sql`${documents.revision} + 1`,
      status: 'queued',
      progress: 0,
      errorCode: null,
      updatedAt: now,
    })
    .where(scoped(db, organizationId).within(documents, eq(documents.id, documentId)))
    .returning({ revision: documents.revision });
  return row?.revision ?? 0;
};

export const listFaqEntries = (
  db: Database,
  organizationId: string,
  afterPosition: number | undefined,
  limit: number,
): Promise<FaqEntry[]> =>
  db
    .select()
    .from(faqEntries)
    .where(
      scoped(db, organizationId).within(
        faqEntries,
        afterPosition === undefined ? undefined : gt(faqEntries.position, afterPosition),
      ),
    )
    .orderBy(asc(faqEntries.position))
    .limit(limit + 1);

export const findFaqEntry = async (
  db: Database,
  organizationId: string,
  entryId: string,
): Promise<FaqEntry | undefined> => {
  const [row] = await db
    .select()
    .from(faqEntries)
    .where(scoped(db, organizationId).within(faqEntries, eq(faqEntries.id, entryId)))
    .limit(1);
  return row;
};

export const summarizeFaqEntries = async (
  db: Database,
  organizationId: string,
): Promise<{ count: number; lastPosition: number }> => {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      lastPosition: sql<number>`coalesce(max(${faqEntries.position}), 0)::int`,
    })
    .from(faqEntries)
    .where(scoped(db, organizationId).within(faqEntries, undefined));
  return row ?? { count: 0, lastPosition: 0 };
};

export const insertFaqEntry = async (
  db: Database,
  organizationId: string,
  values: Omit<NewFaqEntry, 'organizationId'>,
): Promise<FaqEntry> => {
  const [row] = await scoped(db, organizationId).insert(faqEntries, [values]);
  if (!row) throw new Error('faq entry insert returned no row');
  return row;
};

export const updateFaqEntry = async (
  db: Database,
  organizationId: string,
  entryId: string,
  changes: { question?: string | undefined; answer?: string | undefined },
  now: Date,
): Promise<FaqEntry | undefined> => {
  const [row] = await scoped(db, organizationId).update(
    faqEntries,
    {
      ...(changes.question === undefined ? {} : { question: changes.question }),
      ...(changes.answer === undefined ? {} : { answer: changes.answer }),
      updatedAt: now,
    },
    eq(faqEntries.id, entryId),
  );
  return row;
};

export const deleteFaqEntry = async (
  db: Database,
  organizationId: string,
  entryId: string,
): Promise<boolean> => {
  const removed = await scoped(db, organizationId).remove(faqEntries, eq(faqEntries.id, entryId));
  return removed.length > 0;
};

export const deleteFaqChunks = async (
  db: Database,
  organizationId: string,
  documentId: string,
  content: string,
  liveVersion: number,
): Promise<number> => {
  const removed = await scoped(db, organizationId).remove(
    chunks,
    and(eq(chunks.documentId, documentId), eq(chunks.content, content)),
  );
  return removed.filter((chunk) => chunk.documentVersion === liveVersion).length;
};

export const reduceChunkCount = async (
  db: Database,
  organizationId: string,
  documentId: string,
  removedChunks: number,
): Promise<void> => {
  if (removedChunks === 0) return;
  await db
    .update(documents)
    .set({ chunkCount: sql`greatest(${documents.chunkCount} - ${removedChunks}, 0)` })
    .where(scoped(db, organizationId).within(documents, eq(documents.id, documentId)));
};
