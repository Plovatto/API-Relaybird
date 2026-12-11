import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Database } from '../../database/client.js';
import {
  conversations,
  memberships,
  messages,
  users,
  visitors,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import { escapeLike } from '../../lib/sql-like.js';
import type { InboxCounts, InboxFilters, InboxTab } from './staff-conversations.model.js';
import {
  PREVIEW_AUTHOR_TYPES,
  toConversationSummaries,
  type ConversationSummary,
  type PreviewRow,
  type SummaryRow,
} from './staff-conversation.mapper.js';

interface TabRule {
  sort: PgColumn;
  direction: 'asc' | 'desc';
  where: (membershipId: string) => SQL | undefined;
}

const TAB_RULES: Record<InboxTab, TabRule> = {
  queue: {
    sort: conversations.handoffAt,
    direction: 'asc',
    where: () => eq(conversations.status, 'waiting'),
  },
  mine: {
    sort: conversations.lastMessageAt,
    direction: 'desc',
    where: (membershipId) =>
      and(eq(conversations.status, 'assigned'), eq(conversations.assignedTo, membershipId)),
  },
  all: {
    sort: conversations.lastMessageAt,
    direction: 'desc',
    where: () => ne(conversations.status, 'closed'),
  },
  closed: {
    sort: conversations.closedAt,
    direction: 'desc',
    where: () => eq(conversations.status, 'closed'),
  },
};

export const inboxSortValue = (tab: InboxTab, row: SummaryRow): Date => {
  const { conversation } = row;
  if (tab === 'queue') return conversation.handoffAt ?? conversation.lastMessageAt;
  if (tab === 'closed') return conversation.closedAt ?? conversation.lastMessageAt;
  return conversation.lastMessageAt;
};

const summaryColumns = {
  conversation: conversations,
  visitorName: visitors.name,
  visitorEmail: visitors.email,
  assigneeName: sql<string | null>`coalesce(${memberships.displayName}, ${users.name})`,
};

const selectSummaryRows = (db: Database) =>
  db
    .select(summaryColumns)
    .from(conversations)
    .innerJoin(visitors, eq(visitors.id, conversations.visitorId))
    .leftJoin(memberships, eq(memberships.id, conversations.assignedTo))
    .leftJoin(users, eq(users.id, memberships.userId));

const cursorCondition = (
  sort: PgColumn,
  direction: TabRule['direction'],
  cursor: NonNullable<InboxFilters['cursor']>,
): SQL | undefined => {
  const compare = direction === 'asc' ? gt : lt;
  return or(
    compare(sort, cursor.createdAt),
    and(eq(sort, cursor.createdAt), compare(conversations.id, cursor.id)),
  );
};

const searchCondition = (db: Database, organizationId: string, term: string): SQL | undefined => {
  const pattern = `%${escapeLike(term)}%`;
  const matchingMessage = scoped(db, organizationId).within(
    messages,
    and(
      eq(messages.conversationId, conversations.id),
      eq(messages.status, 'final'),
      ne(messages.authorType, 'system'),
      ilike(messages.content, pattern),
    ),
  );
  return or(
    ilike(visitors.name, pattern),
    ilike(visitors.email, pattern),
    exists(
      db
        .select({ one: sql`1` })
        .from(messages)
        .where(matchingMessage),
    ),
  );
};

export const listConversations = (
  db: Database,
  organizationId: string,
  { tab, membershipId, q, cursor, limit }: InboxFilters,
): Promise<SummaryRow[]> => {
  const rule = TAB_RULES[tab];
  const order = rule.direction === 'asc' ? asc : desc;
  return selectSummaryRows(db)
    .where(
      scoped(db, organizationId).within(
        conversations,
        and(
          rule.where(membershipId),
          q ? searchCondition(db, organizationId, q) : undefined,
          cursor ? cursorCondition(rule.sort, rule.direction, cursor) : undefined,
        ),
      ),
    )
    .orderBy(order(rule.sort), order(conversations.id))
    .limit(limit + 1);
};

export const countConversations = async (
  db: Database,
  organizationId: string,
  membershipId: string,
): Promise<InboxCounts> => {
  const counting = (rule: SQL | undefined) =>
    sql<number>`count(*) filter (where ${rule})`.mapWith(Number);
  const [row] = await db
    .select({
      queue: counting(TAB_RULES.queue.where(membershipId)),
      mine: counting(TAB_RULES.mine.where(membershipId)),
      all: counting(TAB_RULES.all.where(membershipId)),
      closed: counting(TAB_RULES.closed.where(membershipId)),
    })
    .from(conversations)
    .where(scoped(db, organizationId).within(conversations, undefined));
  return row ?? { queue: 0, mine: 0, all: 0, closed: 0 };
};

const listPreviews = (
  db: Database,
  organizationId: string,
  conversationIds: readonly string[],
): Promise<PreviewRow[]> =>
  db
    .selectDistinctOn([messages.conversationId], {
      conversationId: messages.conversationId,
      authorType: messages.authorType,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      scoped(db, organizationId).within(
        messages,
        and(
          inArray(messages.conversationId, [...conversationIds]),
          eq(messages.status, 'final'),
          eq(messages.isInternalNote, false),
          inArray(messages.authorType, [...PREVIEW_AUTHOR_TYPES]),
        ),
      ),
    )
    .orderBy(messages.conversationId, desc(messages.createdAt), desc(messages.id));

export const loadSummaries = async (
  db: Database,
  organizationId: string,
  rows: readonly SummaryRow[],
): Promise<ConversationSummary[]> => {
  if (rows.length === 0) return [];
  const previews = await listPreviews(
    db,
    organizationId,
    rows.map(({ conversation }) => conversation.id),
  );
  return toConversationSummaries(rows, previews);
};

export const findConversationSummary = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<ConversationSummary | undefined> => {
  const rows = await selectSummaryRows(db)
    .where(scoped(db, organizationId).within(conversations, eq(conversations.id, conversationId)))
    .limit(1);
  return (await loadSummaries(db, organizationId, rows))[0];
};
