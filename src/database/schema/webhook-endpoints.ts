import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { WEBHOOK_EVENT_TYPES } from '../../config/webhooks.js';
import { memberships } from './memberships.js';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export const WEBHOOK_DISABLED_REASONS = ['failing'] as const;

export type WebhookDisabledReason = (typeof WEBHOOK_DISABLED_REASONS)[number];

export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    description: text('description'),
    events: text('events').array().$type<WebhookEventType[]>().notNull(),
    secretEncrypted: text('secret_encrypted').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    disabledReason: text('disabled_reason').$type<WebhookDisabledReason>(),
    failingSince: timestamp('failing_since', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => memberships.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('webhook_endpoints_organization_id_created_at_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    check('webhook_endpoints_url_check', sql`char_length(${table.url}) <= 2048`),
    check(
      'webhook_endpoints_description_check',
      sql`${table.description} is null or char_length(${table.description}) between 1 and 200`,
    ),
    check('webhook_endpoints_events_not_empty_check', sql`cardinality(${table.events}) >= 1`),
    check(
      'webhook_endpoints_events_check',
      sql`${table.events} <@ array[${quoted(WEBHOOK_EVENT_TYPES)}]::text[]`,
    ),
    check(
      'webhook_endpoints_disabled_reason_check',
      sql`${table.disabledReason} is null or ${table.disabledReason} in (${quoted(WEBHOOK_DISABLED_REASONS)})`,
    ),
  ],
);

export type WebhookEndpoint = typeof webhookEndpoints.$inferSelect;
export type NewWebhookEndpoint = typeof webhookEndpoints.$inferInsert;
