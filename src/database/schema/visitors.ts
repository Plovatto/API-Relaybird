import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';
import { LOCALES, type Locale } from './users.js';

export const visitors = pgTable(
  'visitors',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    locale: text('locale').$type<Locale>().notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastOrigin: text('last_origin'),
    name: text('name'),
    email: text('email'),
    consentAt: timestamp('consent_at', { withTimezone: true }),
  },
  (table) => [
    index('visitors_organization_id_last_seen_at_idx').on(
      table.organizationId,
      table.lastSeenAt.desc(),
    ),
    check('visitors_locale_check', sql`${table.locale} in (${quoted(LOCALES)})`),
    check(
      'visitors_email_consent_check',
      sql`${table.email} is null or ${table.consentAt} is not null`,
    ),
  ],
);

export type Visitor = typeof visitors.$inferSelect;
export type NewVisitor = typeof visitors.$inferInsert;
