import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { FAQ_LIMITS } from '../../config/documents.js';
import { documents } from './documents.js';
import { organizations } from './organizations.js';

export const faqEntries = pgTable(
  'faq_entries',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('faq_entries_document_id_idx').on(table.documentId),
    check(
      'faq_entries_question_check',
      sql`char_length(${table.question}) between 1 and ${sql.raw(String(FAQ_LIMITS.questionMaxLength))}`,
    ),
    check(
      'faq_entries_answer_check',
      sql`char_length(${table.answer}) between 1 and ${sql.raw(String(FAQ_LIMITS.answerMaxLength))}`,
    ),
  ],
);

export type FaqEntry = typeof faqEntries.$inferSelect;
export type NewFaqEntry = typeof faqEntries.$inferInsert;
