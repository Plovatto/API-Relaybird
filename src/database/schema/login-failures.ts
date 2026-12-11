import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const LOGIN_FAILURE_KINDS = ['login', 'confirmation', 'recovery'] as const;

export type LoginFailureKind = (typeof LOGIN_FAILURE_KINDS)[number];

export const loginFailures = pgTable(
  'login_failures',
  {
    id: uuid('id').primaryKey(),
    email: text('email').notNull(),
    ip: text('ip'),
    kind: text('kind').$type<LoginFailureKind>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('login_failures_email_created_at_idx').on(table.email, table.createdAt),
    index('login_failures_ip_created_at_idx').on(table.ip, table.createdAt),
    index('login_failures_created_at_idx').on(table.createdAt),
    check('login_failures_kind_check', sql`${table.kind} in ('login', 'confirmation', 'recovery')`),
  ],
);

export type LoginFailure = typeof loginFailures.$inferSelect;
export type NewLoginFailure = typeof loginFailures.$inferInsert;
