import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import { citations, type Citation } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { Citation as AnswerCitation } from '../assistant/validation.js';

export const insertCitations = async (
  db: Database,
  organizationId: string,
  messageId: string,
  answerCitations: readonly AnswerCitation[],
): Promise<Citation[]> => {
  if (answerCitations.length === 0) return [];
  return scoped(db, organizationId).insert(
    citations,
    answerCitations.map(({ ordinal, chunkId, documentId, title, sourceUrl, snippet, score }) => ({
      id: uuidv7(),
      messageId,
      chunkId,
      documentId,
      documentTitle: title,
      sourceUrl,
      ordinal,
      snippet,
      score,
    })),
  );
};
