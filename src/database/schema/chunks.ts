import { sql } from 'drizzle-orm';
import { customType, index, integer, pgTable, text, uuid, vector } from 'drizzle-orm/pg-core';
import { EMBEDDING } from '../../config/documents.js';
import { documents } from './documents.js';
import { organizations } from './organizations.js';

const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    documentVersion: integer('document_version').notNull(),
    position: integer('position').notNull(),
    content: text('content').notNull(),
    tokenCount: integer('token_count').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING.dimensions }).notNull(),
    searchTsv: tsvector('search_tsv').generatedAlwaysAs(sql`to_tsvector('simple', content)`),
  },
  (table) => [
    index('chunks_embedding_hnsw_idx').using('hnsw', table.embedding.op('vector_cosine_ops')),
    index('chunks_search_tsv_idx').using('gin', table.searchTsv),
    index('chunks_organization_id_document_id_idx').on(table.organizationId, table.documentId),
  ],
);

export type Chunk = typeof chunks.$inferSelect;
export type NewChunk = typeof chunks.$inferInsert;
