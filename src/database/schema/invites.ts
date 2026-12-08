import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export const INVITE_ROLES = ['admin', 'agent'] as const;

export type InviteRole = (typeof INVITE_ROLES)[number];

export const INVITE_LABEL_MAX_LENGTH = 60;

export const invites = pgTable(
  'invites',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    role: text('role').$type<InviteRole>().notNull(),
    label: text('label'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    acceptedBy: uuid('accepted_by').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('invites_organization_id_idx').on(table.organizationId),
    check('invites_role_check', sql`${table.role} in ('admin', 'agent')`),
    check(
      'invites_label_check',
      sql`${table.label} is null or char_length(${table.label}) <= ${sql.raw(String(INVITE_LABEL_MAX_LENGTH))}`,
    ),
  ],
);

export type Invite = typeof invites.$inferSelect;
export type NewInvite = typeof invites.$inferInsert;
