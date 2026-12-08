import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { DOCUMENT_TITLE_MAX_LENGTH } from '../../config/documents.js';
import { organizations } from './organizations.js';
import { users } from './users.js';

export const DOCUMENT_STATUSES = ['queued', 'processing', 'ready', 'failed'] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_SOURCE_TYPES = ['pdf', 'docx', 'txt', 'md', 'url', 'csv', 'faq'] as const;

export type DocumentSourceType = (typeof DOCUMENT_SOURCE_TYPES)[number];

export const DOCUMENT_ERROR_CODES = [
  'DOCUMENT_NO_TEXT',
  'DOCUMENT_ENCRYPTED',
  'DOCUMENT_TOO_LARGE',
  'URL_BLOCKED',
  'URL_UNREACHABLE',
  'PLAN_LIMIT_REACHED',
  'PROCESSING_FAILED',
] as const;

export type DocumentErrorCode = (typeof DOCUMENT_ERROR_CODES)[number];

const quoted = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    sourceType: text('source_type').$type<DocumentSourceType>().notNull(),
    sourceUrl: text('source_url'),
    storageKey: text('storage_key'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
    contentHash: text('content_hash'),
    status: text('status').$type<DocumentStatus>().notNull().default('queued'),
    errorCode: text('error_code').$type<DocumentErrorCode>(),
    progress: integer('progress').notNull().default(0),
    chunkCount: integer('chunk_count').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    version: integer('version').notNull().default(0),
    revision: integer('revision').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('documents_organization_id_created_at_idx').on(
      table.organizationId,
      table.createdAt.desc(),
    ),
    uniqueIndex('documents_organization_id_content_hash_idx').on(
      table.organizationId,
      table.contentHash,
    ),
    uniqueIndex('documents_organization_id_faq_idx')
      .on(table.organizationId)
      .where(sql`${table.sourceType} = 'faq'`),
    check(
      'documents_title_check',
      sql`char_length(${table.title}) between 1 and ${sql.raw(String(DOCUMENT_TITLE_MAX_LENGTH))}`,
    ),
    check(
      'documents_source_type_check',
      sql`${table.sourceType} in (${quoted(DOCUMENT_SOURCE_TYPES)})`,
    ),
    check('documents_status_check', sql`${table.status} in (${quoted(DOCUMENT_STATUSES)})`),
    check(
      'documents_error_code_check',
      sql`${table.errorCode} is null or ${table.errorCode} in (${quoted(DOCUMENT_ERROR_CODES)})`,
    ),
    check('documents_progress_check', sql`${table.progress} between 0 and 100`),
    check('documents_size_bytes_check', sql`${table.sizeBytes} >= 0`),
    check('documents_chunk_count_check', sql`${table.chunkCount} >= 0`),
    check('documents_version_check', sql`${table.version} >= 0 and ${table.revision} >= 0`),
  ],
);

export type Document = typeof documents.$inferSelect;
export type NewDocument = typeof documents.$inferInsert;
