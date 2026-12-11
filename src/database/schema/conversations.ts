import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { VISITOR_LIMITS } from '../../config/widget.js';
import { memberships } from './memberships.js';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';
import { LOCALES, type Locale } from './users.js';
import { visitors } from './visitors.js';

export const CONVERSATION_STATUSES = ['ai', 'waiting', 'assigned', 'closed'] as const;

export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const HANDOFF_REASONS = [
  'visitor_request',
  'expression',
  'two_fallbacks',
  'quota',
  'ai_unavailable',
] as const;

export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export const CONVERSATION_CLOSERS = ['visitor', 'agent', 'system'] as const;

export type ConversationCloser = (typeof CONVERSATION_CLOSERS)[number];

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    visitorId: uuid('visitor_id')
      .notNull()
      .references(() => visitors.id, { onDelete: 'cascade' }),
    status: text('status').$type<ConversationStatus>().notNull(),
    locale: text('locale').$type<Locale>().notNull(),
    assignedTo: uuid('assigned_to').references(() => memberships.id, { onDelete: 'set null' }),
    handoffReason: text('handoff_reason').$type<HandoffReason>(),
    handoffAt: timestamp('handoff_at', { withTimezone: true }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    firstHandoffAt: timestamp('first_handoff_at', { withTimezone: true }),
    firstAssignedAt: timestamp('first_assigned_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: text('closed_by').$type<ConversationCloser>(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    visitorSeenAt: timestamp('visitor_seen_at', { withTimezone: true }),
    pageUrl: text('page_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('conversations_organization_id_status_last_message_at_idx').on(
      table.organizationId,
      table.status,
      table.lastMessageAt.desc(),
    ),
    index('conversations_assigned_to_idx')
      .on(table.assignedTo)
      .where(sql`${table.status} = 'assigned'`),
    index('conversations_organization_id_created_at_idx').on(table.organizationId, table.createdAt),
    index('conversations_status_last_message_at_open_idx')
      .on(table.status, table.lastMessageAt)
      .where(sql`${table.status} <> 'closed'`),
    index('conversations_organization_id_last_message_at_idx').on(
      table.organizationId,
      table.lastMessageAt,
    ),
    uniqueIndex('conversations_visitor_id_open_idx')
      .on(table.visitorId)
      .where(sql`${table.status} <> 'closed'`),
    check('conversations_status_check', sql`${table.status} in (${quoted(CONVERSATION_STATUSES)})`),
    check('conversations_locale_check', sql`${table.locale} in (${quoted(LOCALES)})`),
    check(
      'conversations_handoff_reason_check',
      sql`${table.handoffReason} is null or ${table.handoffReason} in (${quoted(HANDOFF_REASONS)})`,
    ),
    check(
      'conversations_closed_by_check',
      sql`${table.closedBy} is null or ${table.closedBy} in (${quoted(CONVERSATION_CLOSERS)})`,
    ),
    check(
      'conversations_page_url_check',
      sql`${table.pageUrl} is null or char_length(${table.pageUrl}) <= ${sql.raw(String(VISITOR_LIMITS.pageUrlMaxLength))}`,
    ),
  ],
);

export type Conversation = typeof conversations.$inferSelect;
export type NewConversation = typeof conversations.$inferInsert;
