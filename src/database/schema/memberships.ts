import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  DISPLAY_NAME_MAX_LENGTH,
  PRESENCE_STATUSES,
  type PresenceStatus,
} from '../../config/conversations.js';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';
import { users } from './users.js';

export const ROLES = ['owner', 'admin', 'agent'] as const;

export type Role = (typeof ROLES)[number];

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<Role>().notNull(),
    displayName: text('display_name'),
    presence: text('presence').$type<PresenceStatus>().notNull().default('online'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('memberships_organization_id_idx').on(table.organizationId),
    unique('memberships_organization_user_unique').on(table.organizationId, table.userId),
    uniqueIndex('memberships_one_owner_per_organization_idx')
      .on(table.organizationId)
      .where(sql`${table.role} = 'owner'`),
    check('memberships_role_check', sql`${table.role} in ('owner', 'admin', 'agent')`),
    check(
      'memberships_display_name_check',
      sql`${table.displayName} is null or char_length(${table.displayName}) between 1 and ${sql.raw(String(DISPLAY_NAME_MAX_LENGTH))}`,
    ),
    check('memberships_presence_check', sql`${table.presence} in (${quoted(PRESENCE_STATUSES)})`),
  ],
);

export type Membership = typeof memberships.$inferSelect;
export type NewMembership = typeof memberships.$inferInsert;
