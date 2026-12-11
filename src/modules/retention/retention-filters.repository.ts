import { and, eq, gte, lt, sql, type SQL } from 'drizzle-orm';
import { DAY_MS, VISITOR_RETENTION_DAYS } from '../../config/retention.js';
import { conversations, visitors } from '../../database/schema/index.js';

const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);

export const retentionFilters = (now: Date) => ({
  conversations: (retentionDays: number): SQL =>
    lt(conversations.lastMessageAt, daysBefore(now, retentionDays)),
  visitors: (retentionDays: number): SQL => {
    const keptConversation = and(
      eq(conversations.visitorId, visitors.id),
      gte(conversations.lastMessageAt, daysBefore(now, retentionDays)),
    );
    return sql`${lt(visitors.lastSeenAt, daysBefore(now, VISITOR_RETENTION_DAYS))} and not exists (select 1 from ${conversations} where ${keptConversation})`;
  },
});

export type RetentionFilters = ReturnType<typeof retentionFilters>;
