import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { quoted } from './sql-lists.js';
import type { Locale } from './users.js';

export const PLANS = ['free', 'pro'] as const;

export type Plan = (typeof PLANS)[number];

export const PLAN_STATUSES = [
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
] as const;

export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    timezone: text('timezone').notNull().default('America/Sao_Paulo'),
    defaultLocale: text('default_locale').$type<Locale>().notNull().default('en'),
    plan: text('plan').$type<Plan>().notNull().default('free'),
    planStatus: text('plan_status').$type<PlanStatus>(),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    pastDueSince: timestamp('past_due_since', { withTimezone: true }),
    retentionGraceUntil: timestamp('retention_grace_until', { withTimezone: true }),
    isDemo: boolean('is_demo').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('organizations_default_locale_check', sql`${table.defaultLocale} in ('pt', 'en')`),
    check('organizations_plan_check', sql`${table.plan} in ('free', 'pro')`),
    check(
      'organizations_plan_status_check',
      sql`${table.planStatus} is null or ${table.planStatus} in (${quoted(PLAN_STATUSES)})`,
    ),
    uniqueIndex('organizations_stripe_customer_id_idx')
      .on(table.stripeCustomerId)
      .where(sql`${table.stripeCustomerId} is not null`),
  ],
);

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
