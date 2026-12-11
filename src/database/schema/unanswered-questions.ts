import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { messages } from './messages.js';
import { organizations } from './organizations.js';

export const unansweredQuestions = pgTable(
  'unanswered_questions',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    normalizedText: text('normalized_text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('unanswered_questions_organization_id_normalized_text_idx').on(
      table.organizationId,
      table.normalizedText,
    ),
    index('unanswered_questions_message_id_idx').on(table.messageId),
  ],
);

export type UnansweredQuestion = typeof unansweredQuestions.$inferSelect;
export type NewUnansweredQuestion = typeof unansweredQuestions.$inferInsert;
