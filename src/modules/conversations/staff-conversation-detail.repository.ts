import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  conversations,
  memberships,
  messages,
  users,
  visitors,
  type Citation,
  type Conversation,
  type Message,
  type Visitor,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { PageCursor } from '../../lib/pagination.js';
import { listCitationsForMessages } from './citations.repository.js';
import { listFinalMessagesWithAuthor } from './messages.repository.js';

export interface StaffMemberRow {
  membershipId: string;
  displayName: string;
}

export interface StaffConversationRow {
  conversation: Conversation;
  visitor: Visitor;
  assignee: StaffMemberRow | null;
}

export interface StaffMessageRow {
  message: Message;
  author: StaffMemberRow | null;
  citations: Citation[];
}

export interface LastMessageRow {
  authorType: Message['authorType'];
  content: string;
  createdAt: Date;
}

interface MemberJoin {
  membershipId: string | null;
  displayName: string | null;
  accountName: string | null;
}

const toMember = ({ membershipId, displayName, accountName }: MemberJoin): StaffMemberRow | null => {
  const name = displayName ?? accountName;
  return membershipId === null || name === null ? null : { membershipId, displayName: name };
};

export const findStaffConversation = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<StaffConversationRow | undefined> => {
  const [row] = await db
    .select({
      conversation: conversations,
      visitor: visitors,
      membershipId: memberships.id,
      displayName: memberships.displayName,
      accountName: users.name,
    })
    .from(conversations)
    .innerJoin(visitors, eq(visitors.id, conversations.visitorId))
    .leftJoin(memberships, eq(memberships.id, conversations.assignedTo))
    .leftJoin(users, eq(users.id, memberships.userId))
    .where(scoped(db, organizationId).within(conversations, eq(conversations.id, conversationId)))
    .limit(1);
  return row && { conversation: row.conversation, visitor: row.visitor, assignee: toMember(row) };
};

export const findLastPreviewableMessage = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<LastMessageRow | undefined> => {
  const [row] = await db
    .select({
      authorType: messages.authorType,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      scoped(db, organizationId).within(
        messages,
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.status, 'final'),
          eq(messages.isInternalNote, false),
          inArray(messages.authorType, ['visitor', 'ai', 'agent']),
        ),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);
  return row;
};

export const listStaffMessages = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  limit: number,
  before?: PageCursor,
): Promise<{ rows: StaffMessageRow[]; hasOlder: boolean }> => {
  const found = await listFinalMessagesWithAuthor(db, organizationId, conversationId, {
    limit: limit + 1,
    includeNotes: true,
    ...(before ? { before } : {}),
  });
  const page = found.slice(0, limit).reverse();
  const citations = await listCitationsForMessages(
    db,
    organizationId,
    page.map(({ message }) => message.id),
  );
  return {
    hasOlder: found.length > limit,
    rows: page.map((row) => ({
      message: row.message,
      author: toMember(row),
      citations: citations.filter(({ messageId }) => messageId === row.message.id),
    })),
  };
};
