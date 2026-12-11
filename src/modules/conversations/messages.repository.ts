import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import {
  conversations,
  memberships,
  messages,
  users,
  type Message,
  type MessageFeedback,
  type MessageOutcome,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { PageCursor } from '../../lib/pagination.js';
import { RATEABLE_OUTCOMES } from './answer-outcomes.js';
import type { SystemMessageKey } from './system-messages.js';

export interface NewSystemMessage {
  conversationId: string;
  key: SystemMessageKey;
  authorMembershipId?: string;
  now: Date;
}

export interface NewVisitorMessage {
  conversationId: string;
  clientId: string;
  content: string;
  now: Date;
}

export interface NewAgentMessage {
  conversationId: string;
  clientId: string;
  content: string;
  isInternalNote: boolean;
  authorMembershipId: string;
  now: Date;
}

export interface AnswerFields {
  content: string;
  outcome: MessageOutcome;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}

export interface ConversationTurn {
  authorType: 'visitor' | 'ai';
  content: string;
}

export const insertSystemMessage = async (
  db: Database,
  organizationId: string,
  { conversationId, key, authorMembershipId, now }: NewSystemMessage,
): Promise<Message> => {
  const [row] = await scoped(db, organizationId).insert(messages, [
    {
      id: uuidv7(),
      conversationId,
      authorType: 'system',
      authorMembershipId: authorMembershipId ?? null,
      content: key,
      status: 'final',
      createdAt: now,
    },
  ]);
  if (!row) throw new Error('System message insert returned no row');
  return row;
};

export const findMessageByClientId = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  clientId: string,
): Promise<Message | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    messages,
    and(eq(messages.conversationId, conversationId), eq(messages.clientId, clientId)),
  );
  return row;
};

export const insertVisitorMessage = async (
  db: Database,
  organizationId: string,
  { conversationId, clientId, content, now }: NewVisitorMessage,
): Promise<Message> => {
  const [row] = await scoped(db, organizationId).insert(messages, [
    {
      id: uuidv7(),
      conversationId,
      authorType: 'visitor',
      content,
      status: 'final',
      clientId,
      createdAt: now,
    },
  ]);
  if (!row) throw new Error('Visitor message insert returned no row');
  return row;
};

export const insertAgentMessage = async (
  db: Database,
  organizationId: string,
  { conversationId, clientId, content, isInternalNote, authorMembershipId, now }: NewAgentMessage,
): Promise<Message> => {
  const [row] = await scoped(db, organizationId).insert(messages, [
    {
      id: uuidv7(),
      conversationId,
      authorType: 'agent',
      authorMembershipId,
      content,
      isInternalNote,
      status: 'final',
      clientId,
      createdAt: now,
    },
  ]);
  if (!row) throw new Error('Agent message insert returned no row');
  return row;
};

export const insertStreamingAiMessage = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  now: Date,
): Promise<Message> => {
  const [row] = await scoped(db, organizationId).insert(messages, [
    {
      id: uuidv7(),
      conversationId,
      authorType: 'ai',
      content: '',
      status: 'streaming',
      createdAt: now,
    },
  ]);
  if (!row) throw new Error('AI message insert returned no row');
  return row;
};

export const finalizeAiMessage = async (
  db: Database,
  organizationId: string,
  messageId: string,
  fields: AnswerFields,
): Promise<Message> => {
  const [row] = await scoped(db, organizationId).update(
    messages,
    { ...fields, status: 'final' },
    eq(messages.id, messageId),
  );
  if (!row) throw new Error('AI message update returned no row');
  return row;
};

export const deleteStreamingMessage = async (
  db: Database,
  organizationId: string,
  messageId: string,
): Promise<void> => {
  await scoped(db, organizationId).remove(
    messages,
    and(eq(messages.id, messageId), eq(messages.status, 'streaming')),
  );
};

export const listConversationTurns = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  beforeVisitorMessageId: string,
  limit: number,
): Promise<ConversationTurn[]> => {
  const rows = await db
    .select({ authorType: messages.authorType, content: messages.content })
    .from(messages)
    .where(
      scoped(db, organizationId).within(
        messages,
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.status, 'final'),
          eq(messages.isInternalNote, false),
          inArray(messages.authorType, ['visitor', 'ai']),
          or(eq(messages.authorType, 'ai'), lt(messages.id, beforeVisitorMessageId)),
        ),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(limit);
  return rows
    .reverse()
    .flatMap(({ authorType, content }) =>
      authorType === 'visitor' || authorType === 'ai' ? [{ authorType, content }] : [],
    );
};

export const findPreviousAiOutcome = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<MessageOutcome | null> => {
  const [row] = await db
    .select({ outcome: messages.outcome })
    .from(messages)
    .where(
      scoped(db, organizationId).within(
        messages,
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.authorType, 'ai'),
          eq(messages.status, 'final'),
        ),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(1);
  return row?.outcome ?? null;
};

export interface VisitorConversationMessage {
  message: Message;
  agentDisplayName: string | null;
}

export interface FinalMessageWithAuthor {
  message: Message;
  membershipId: string | null;
  displayName: string | null;
  accountName: string | null;
}

export interface FinalMessagesFilter {
  limit: number;
  includeNotes: boolean;
  before?: PageCursor;
}

export const listFinalMessagesWithAuthor = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  { limit, includeNotes, before }: FinalMessagesFilter,
): Promise<FinalMessageWithAuthor[]> =>
  db
    .select({
      message: messages,
      membershipId: memberships.id,
      displayName: memberships.displayName,
      accountName: users.name,
    })
    .from(messages)
    .leftJoin(memberships, eq(memberships.id, messages.authorMembershipId))
    .leftJoin(users, eq(users.id, memberships.userId))
    .where(
      scoped(db, organizationId).within(
        messages,
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.status, 'final'),
          includeNotes ? undefined : eq(messages.isInternalNote, false),
          before &&
            or(
              lt(messages.createdAt, before.createdAt),
              and(eq(messages.createdAt, before.createdAt), lt(messages.id, before.id)),
            ),
        ),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(limit);

export const listVisitorConversationMessages = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  limit: number,
): Promise<VisitorConversationMessage[]> => {
  const rows = await listFinalMessagesWithAuthor(db, organizationId, conversationId, {
    limit,
    includeNotes: false,
  });
  return rows
    .map(({ message, displayName, accountName }) => ({
      message,
      agentDisplayName: displayName ?? accountName,
    }))
    .reverse();
};

export const setVisitorFeedback = async (
  db: Database,
  organizationId: string,
  visitorId: string,
  messageId: string,
  value: MessageFeedback | null,
): Promise<Message | undefined> => {
  const tenant = scoped(db, organizationId);
  const ownConversations = db
    .select({ id: conversations.id })
    .from(conversations)
    .where(tenant.within(conversations, eq(conversations.visitorId, visitorId)));
  const [row] = await tenant.update(
    messages,
    { feedback: value },
    and(
      eq(messages.id, messageId),
      eq(messages.authorType, 'ai'),
      eq(messages.status, 'final'),
      eq(messages.isInternalNote, false),
      inArray(messages.outcome, [...RATEABLE_OUTCOMES]),
      inArray(messages.conversationId, ownConversations),
    ),
  );
  return row;
};
