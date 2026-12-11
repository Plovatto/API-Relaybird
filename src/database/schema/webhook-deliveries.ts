import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';
import { webhookEndpoints } from './webhook-endpoints.js';

export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'succeeded', 'failed', 'canceled'] as const;

export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];

export const WEBHOOK_DELIVERY_ERROR_CODES = [
  'TIMEOUT',
  'CONNECTION_FAILED',
  'URL_BLOCKED',
  'REDIRECT_NOT_FOLLOWED',
  'HTTP_ERROR',
] as const;

export type WebhookDeliveryErrorCode = (typeof WEBHOOK_DELIVERY_ERROR_CODES)[number];

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    eventCreatedAt: timestamp('event_created_at', { withTimezone: true }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    isTest: boolean('is_test').notNull().default(false),
    attempt: integer('attempt').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull(),
    status: text('status').$type<WebhookDeliveryStatus>().notNull().default('pending'),
    responseStatus: integer('response_status'),
    responseExcerpt: text('response_excerpt'),
    errorCode: text('error_code').$type<WebhookDeliveryErrorCode>(),
    durationMs: integer('duration_ms'),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('webhook_deliveries_endpoint_id_created_at_idx').on(
      table.endpointId,
      table.createdAt.desc(),
    ),
    index('webhook_deliveries_organization_id_created_at_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('webhook_deliveries_created_at_settled_idx')
      .on(table.createdAt)
      .where(sql`${table.status} <> 'pending'`),
    check(
      'webhook_deliveries_status_check',
      sql`${table.status} in (${quoted(WEBHOOK_DELIVERY_STATUSES)})`,
    ),
    check(
      'webhook_deliveries_error_code_check',
      sql`${table.errorCode} is null or ${table.errorCode} in (${quoted(WEBHOOK_DELIVERY_ERROR_CODES)})`,
    ),
    check(
      'webhook_deliveries_response_excerpt_check',
      sql`${table.responseExcerpt} is null or octet_length(${table.responseExcerpt}) <= 1024`,
    ),
  ],
);

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type NewWebhookDelivery = typeof webhookDeliveries.$inferInsert;
