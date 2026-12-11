import { eq } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  conversations,
  visitors,
  type Citation,
  type Message,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { PageCursor } from '../../lib/pagination.js';
import { listCitationsForMessages } from './citations.repository.js';
import { listFinalMessagesWithAuthor } from './messages.repository.js';

interface StaffMemberRow {
  membershipId: string;
  displayName: string;
}

export interface StaffMessageRow {
  message: Message;
  author: StaffMemberRow | null;
  citations: Citation[];
}

export const findConversationExtras = async (
  db: Database,
  organizationId: string,
  conversationId: string,
) => {
  const [row] = await db
    .select({
      pageUrl: conversations.pageUrl,
      visitorSeenAt: conversations.visitorSeenAt,
      email: visitors.email,
      consentAt: visitors.consentAt,
      locale: visitors.locale,
      firstSeenAt: visitors.firstSeenAt,
    })
    .from(conversations)
    .innerJoin(visitors, eq(visitors.id, conversations.visitorId))
    .where(scoped(db, organizationId).within(conversations, eq(conversations.id, conversationId)))
    .limit(1);
  return row;
};

export type ConversationExtras = NonNullable<Awaited<ReturnType<typeof findConversationExtras>>>;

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
    rows: page.map(({ message, membershipId, displayName, accountName }) => {
      const name = displayName ?? accountName;
      return {
        message,
        author: membershipId === null || name === null ? null : { membershipId, displayName: name },
        citations: citations.filter(({ messageId }) => messageId === message.id),
      };
    }),
  };
};
