import { doublePrecision, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { chunks } from './chunks.js';
import { documents } from './documents.js';
import { messages } from './messages.js';
import { organizations } from './organizations.js';

export const citations = pgTable(
  'citations',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    chunkId: uuid('chunk_id').references(() => chunks.id, { onDelete: 'set null' }),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    documentTitle: text('document_title').notNull(),
    sourceUrl: text('source_url'),
    ordinal: integer('ordinal').notNull(),
    snippet: text('snippet').notNull(),
    score: doublePrecision('score').notNull(),
  },
  (table) => [
    index('citations_message_id_idx').on(table.messageId),
    index('citations_document_id_idx').on(table.documentId),
  ],
);

export type Citation = typeof citations.$inferSelect;
export type NewCitation = typeof citations.$inferInsert;
