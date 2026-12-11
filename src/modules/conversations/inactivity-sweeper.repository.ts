import { and, asc, eq, lte, min, ne, or, type SQL } from 'drizzle-orm';
import { INACTIVITY_LIMITS_MS } from '../../config/conversations.js';
import type { Database } from '../../database/client.js';
import { conversations, type ConversationStatus } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

type OpenStatus = keyof typeof INACTIVITY_LIMITS_MS;

const OPEN_STATUSES = Object.keys(INACTIVITY_LIMITS_MS) as OpenStatus[];

export interface DueConversation {
  id: string;
  organizationId: string;
}

export interface OldestActivity {
  status: OpenStatus;
  lastMessageAt: Date;
}

const dueCondition = (now: Date): SQL | undefined =>
  or(
    ...OPEN_STATUSES.map((status) =>
      and(
        eq(conversations.status, status),
        lte(conversations.lastMessageAt, new Date(now.getTime() - INACTIVITY_LIMITS_MS[status])),
      ),
    ),
  );

export const findDueConversations = (
  db: Database,
  now: Date,
  limit: number,
): Promise<DueConversation[]> =>
  db
    .select({ id: conversations.id, organizationId: conversations.organizationId })
    .from(conversations)
    .where(dueCondition(now))
    .orderBy(asc(conversations.lastMessageAt))
    .limit(limit);

export const lockDueConversation = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  now: Date,
): Promise<{ status: ConversationStatus; visitorId: string } | undefined> => {
  const [row] = await db
    .select({ status: conversations.status, visitorId: conversations.visitorId })
    .from(conversations)
    .where(
      scoped(db, organizationId).within(
        conversations,
        and(eq(conversations.id, conversationId), dueCondition(now)),
      ),
    )
    .for('update');
  return row;
};

export const findOldestActivityByStatus = async (db: Database): Promise<OldestActivity[]> => {
  const rows = await db
    .select({ status: conversations.status, lastMessageAt: min(conversations.lastMessageAt) })
    .from(conversations)
    .where(ne(conversations.status, 'closed'))
    .groupBy(conversations.status);
  return rows.flatMap(({ status, lastMessageAt }) =>
    lastMessageAt === null || status === 'closed' ? [] : [{ status, lastMessageAt }],
  );
};
