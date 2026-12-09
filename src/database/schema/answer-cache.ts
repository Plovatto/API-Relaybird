import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

export interface CachedCitation {
  ordinal: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sourceUrl: string | null;
  snippet: string;
  score: number;
}

export const answerCache = pgTable(
  'answer_cache',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    questionHash: text('question_hash').notNull(),
    kbVersion: integer('kb_version').notNull(),
    answer: text('answer').notNull(),
    citations: jsonb('citations').$type<CachedCitation[]>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.questionHash, table.kbVersion] }),
    index('answer_cache_expires_at_idx').on(table.expiresAt),
  ],
);

export type AnswerCacheRow = typeof answerCache.$inferSelect;
export type NewAnswerCacheRow = typeof answerCache.$inferInsert;
