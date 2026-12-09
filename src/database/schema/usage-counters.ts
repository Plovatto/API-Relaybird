import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { USAGE_PERIOD_PATTERN } from '../../config/assistant.js';
import { organizations } from './organizations.js';

export const usageCounters = pgTable(
  'usage_counters',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    period: text('period').notNull(),
    aiMessages: integer('ai_messages').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.period] }),
    check(
      'usage_counters_period_check',
      sql`${table.period} ~ ${sql.raw(`'${USAGE_PERIOD_PATTERN}'`)}`,
    ),
    check(
      'usage_counters_counts_check',
      sql`${table.aiMessages} >= 0 and ${table.tokensIn} >= 0 and ${table.tokensOut} >= 0`,
    ),
  ],
);

export type UsageCounter = typeof usageCounters.$inferSelect;
export type NewUsageCounter = typeof usageCounters.$inferInsert;
