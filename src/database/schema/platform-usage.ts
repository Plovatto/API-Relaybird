import { date, integer, pgTable } from 'drizzle-orm/pg-core';

export const platformUsage = pgTable('platform_usage', {
  day: date('day', { mode: 'string' }).primaryKey(),
  llmCalls: integer('llm_calls').notNull().default(0),
  embedCalls: integer('embed_calls').notNull().default(0),
});

export type PlatformUsage = typeof platformUsage.$inferSelect;
