import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { ANSWER_OUTCOMES } from '../../config/assistant.js';
import { conversations } from './conversations.js';
import { memberships } from './memberships.js';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';

export const MESSAGE_AUTHOR_TYPES = ['visitor', 'ai', 'agent', 'system'] as const;

export type MessageAuthorType = (typeof MESSAGE_AUTHOR_TYPES)[number];

export const MESSAGE_STATUSES = ['streaming', 'final'] as const;

export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const MESSAGE_FEEDBACK_VALUES = ['helpful', 'not_helpful'] as const;

export type MessageFeedback = (typeof MESSAGE_FEEDBACK_VALUES)[number];

export type MessageOutcome = (typeof ANSWER_OUTCOMES)[number];

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    authorType: text('author_type').$type<MessageAuthorType>().notNull(),
    authorMembershipId: uuid('author_membership_id').references(() => memberships.id, {
      onDelete: 'set null',
    }),
    isInternalNote: boolean('is_internal_note').notNull().default(false),
    content: text('content').notNull(),
    status: text('status').$type<MessageStatus>().notNull().default('final'),
    feedback: text('feedback').$type<MessageFeedback>(),
    outcome: text('outcome').$type<MessageOutcome>(),
    clientId: text('client_id'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    latencyMs: integer('latency_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('messages_conversation_id_created_at_idx').on(table.conversationId, table.createdAt),
    index('messages_author_membership_id_idx').on(table.authorMembershipId),
    unique('messages_conversation_id_client_id_unique').on(table.conversationId, table.clientId),
    check(
      'messages_author_type_check',
      sql`${table.authorType} in (${quoted(MESSAGE_AUTHOR_TYPES)})`,
    ),
    check('messages_status_check', sql`${table.status} in (${quoted(MESSAGE_STATUSES)})`),
    check(
      'messages_feedback_check',
      sql`${table.feedback} is null or ${table.feedback} in (${quoted(MESSAGE_FEEDBACK_VALUES)})`,
    ),
    check(
      'messages_outcome_check',
      sql`${table.outcome} is null or ${table.outcome} in (${quoted(ANSWER_OUTCOMES)})`,
    ),
  ],
);

export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
