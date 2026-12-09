import { and, eq, gt } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  answerCache,
  type AnswerCacheRow,
  type NewAnswerCacheRow,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export interface AnswerCacheKey {
  organizationId: string;
  questionHash: string;
  kbVersion: number;
}

export const findValidCachedAnswer = async (
  db: Database,
  { organizationId, questionHash, kbVersion }: AnswerCacheKey,
  now: Date,
): Promise<AnswerCacheRow | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    answerCache,
    and(
      eq(answerCache.questionHash, questionHash),
      eq(answerCache.kbVersion, kbVersion),
      gt(answerCache.expiresAt, now),
    ),
  );
  return row;
};

export const upsertCachedAnswer = async (db: Database, entry: NewAnswerCacheRow): Promise<void> => {
  await db
    .insert(answerCache)
    .values(entry)
    .onConflictDoUpdate({
      target: [answerCache.organizationId, answerCache.questionHash, answerCache.kbVersion],
      set: {
        answer: entry.answer,
        citations: entry.citations,
        expiresAt: entry.expiresAt,
        createdAt: entry.createdAt,
      },
    });
};
