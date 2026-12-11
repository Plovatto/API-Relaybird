import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export const AUDIT_EVENT_TYPES = [
  'auth.login',
  'auth.login_failed',
  'invite.created',
  'invite.revoked',
  'invite.accepted',
  'member.role_changed',
  'member.removed',
  'member.left',
  'org.ownership_transferred',
  'document.created',
  'document.replaced',
  'document.deleted',
  'assistant.updated',
  'widget.updated',
  'widget.key_rotated',
  'conversations.exported',
  'billing.checkout_started',
  'billing.portal_opened',
  'billing.plan_changed',
  'webhook.created',
  'webhook.updated',
  'webhook.deleted',
  'webhook.secret_rotated',
  'webhook.disabled',
  'conversation.deleted',
  'org.deleted',
] as const;

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

const typeList = sql.raw(AUDIT_EVENT_TYPES.map((type) => `'${type}'`).join(', '));

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    type: text('type').$type<AuditEventType>().notNull(),
    targetType: text('target_type'),
    targetId: uuid('target_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    ip: text('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('audit_events_organization_id_created_at_idx').on(
      table.organizationId,
      table.createdAt.desc(),
    ),
    index('audit_events_created_at_idx').on(table.createdAt),
    index('audit_events_actor_user_id_created_at_idx').on(
      table.actorUserId,
      table.createdAt.desc(),
    ),
    check('audit_events_type_check', sql`${table.type} in (${typeList})`),
  ],
);

export type AuditEvent = typeof auditEvents.$inferSelect;
export type NewAuditEvent = typeof auditEvents.$inferInsert;
