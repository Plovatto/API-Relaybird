import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  EXPORT_ERROR_CODES,
  EXPORT_KINDS,
  EXPORT_STATUSES,
  type ExportErrorCode,
  type ExportKind,
  type ExportStatus,
} from '../../config/conversations.js';
import { memberships } from './memberships.js';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';

export const exports = pgTable(
  'exports',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    requestedBy: uuid('requested_by').references(() => memberships.id, { onDelete: 'set null' }),
    kind: text('kind').$type<ExportKind>().notNull(),
    status: text('status').$type<ExportStatus>().notNull(),
    periodFrom: date('period_from', { mode: 'string' }).notNull(),
    periodTo: date('period_to', { mode: 'string' }).notNull(),
    storageKey: text('storage_key'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    rowCount: integer('row_count'),
    errorCode: text('error_code').$type<ExportErrorCode>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('exports_organization_id_created_at_idx').on(
      table.organizationId,
      table.createdAt.desc(),
    ),
    check('exports_kind_check', sql`${table.kind} in (${quoted(EXPORT_KINDS)})`),
    check('exports_status_check', sql`${table.status} in (${quoted(EXPORT_STATUSES)})`),
    check(
      'exports_error_code_check',
      sql`${table.errorCode} is null or ${table.errorCode} in (${quoted(EXPORT_ERROR_CODES)})`,
    ),
    check('exports_period_check', sql`${table.periodTo} >= ${table.periodFrom}`),
  ],
);

export type ExportRow = typeof exports.$inferSelect;
export type NewExportRow = typeof exports.$inferInsert;
