import { ANSWER_CACHE_TTL_MS } from '../../config/assistant.js';
import type { Database } from '../../database/client.js';
import type { CachedCitation } from '../../database/schema/index.js';
import { hashContent } from '../../lib/content-hash.js';
import type { Locale } from '../../lib/app-error.js';
import {
  findValidCachedAnswer,
  upsertCachedAnswer,
  type AnswerCacheKey,
} from './answer-cache.repository.js';
import { normalizeQuestion } from './normalize-question.js';
import type { Citation } from './validation.js';

export interface CachedAnswer {
  answer: string;
  citations: Citation[];
}

const encoder = new TextEncoder();

export const questionHashOf = (locale: Locale, standaloneQuestion: string): string =>
  hashContent(encoder.encode(`${locale}\n${normalizeQuestion(standaloneQuestion)}`));

const toCachedCitation = (citation: Citation): CachedCitation => ({
  ordinal: citation.ordinal,
  chunkId: citation.chunkId,
  documentId: citation.documentId,
  documentTitle: citation.title,
  sourceUrl: citation.sourceUrl,
  snippet: citation.snippet,
  score: citation.score,
});

const fromCachedCitation = (citation: CachedCitation): Citation => ({
  ordinal: citation.ordinal,
  chunkId: citation.chunkId,
  documentId: citation.documentId,
  title: citation.documentTitle,
  sourceUrl: citation.sourceUrl,
  snippet: citation.snippet,
  score: citation.score,
});

export const readCachedAnswer = async (
  db: Database,
  lookup: AnswerCacheKey,
  now: Date,
): Promise<CachedAnswer | undefined> => {
  const row = await findValidCachedAnswer(db, lookup, now);
  return row === undefined
    ? undefined
    : { answer: row.answer, citations: row.citations.map(fromCachedCitation) };
};

export const storeCachedAnswer = (
  db: Database,
  lookup: AnswerCacheKey,
  value: CachedAnswer,
  now: Date,
): Promise<void> =>
  upsertCachedAnswer(db, {
    ...lookup,
    answer: value.answer,
    citations: value.citations.map(toCachedCitation),
    expiresAt: new Date(now.getTime() + ANSWER_CACHE_TTL_MS),
    createdAt: now,
  });
