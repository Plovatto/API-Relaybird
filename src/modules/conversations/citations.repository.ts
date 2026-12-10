import { inArray } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import { chunks, citations, documents, type Citation } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { Citation as AnswerCitation } from '../assistant/validation.js';

const lockExisting = async (
  db: Database,
  organizationId: string,
  table: typeof chunks | typeof documents,
  ids: readonly string[],
): Promise<Set<string>> => {
  const rows: { id: string }[] = await db
    .select({ id: table.id })
    .from(table)
    .where(scoped(db, organizationId).within(table, inArray(table.id, [...new Set(ids)])))
    .for('key share');
  return new Set(rows.map(({ id }) => id));
};

export const insertCitations = async (
  db: Database,
  organizationId: string,
  messageId: string,
  answerCitations: readonly AnswerCitation[],
): Promise<Citation[]> => {
  if (answerCitations.length === 0) return [];
  const liveChunks = await lockExisting(
    db,
    organizationId,
    chunks,
    answerCitations.map(({ chunkId }) => chunkId),
  );
  const liveDocuments = await lockExisting(
    db,
    organizationId,
    documents,
    answerCitations.map(({ documentId }) => documentId),
  );
  return scoped(db, organizationId).insert(
    citations,
    answerCitations.map(({ ordinal, chunkId, documentId, title, sourceUrl, snippet, score }) => ({
      id: uuidv7(),
      messageId,
      chunkId: liveChunks.has(chunkId) ? chunkId : null,
      documentId: liveDocuments.has(documentId) ? documentId : null,
      documentTitle: title,
      sourceUrl,
      ordinal,
      snippet,
      score,
    })),
  );
};

export const listCitationsForMessages = async (
  db: Database,
  organizationId: string,
  messageIds: readonly string[],
): Promise<Citation[]> => {
  if (messageIds.length === 0) return [];
  const rows = await scoped(db, organizationId).select(
    citations,
    inArray(citations.messageId, [...messageIds]),
  );
  return rows.sort((first, second) => first.ordinal - second.ordinal);
};
