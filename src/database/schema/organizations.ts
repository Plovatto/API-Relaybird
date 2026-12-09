import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Locale } from './users.js';

export const PLANS = ['free', 'pro'] as const;

export type Plan = (typeof PLANS)[number];

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    timezone: text('timezone').notNull().default('America/Sao_Paulo'),
    defaultLocale: text('default_locale').$type<Locale>().notNull().default('en'),
    plan: text('plan').$type<Plan>().notNull().default('free'),
    isDemo: boolean('is_demo').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('organizations_default_locale_check', sql`${table.defaultLocale} in ('pt', 'en')`),
    check('organizations_plan_check', sql`${table.plan} in ('free', 'pro')`),
  ],
);

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
