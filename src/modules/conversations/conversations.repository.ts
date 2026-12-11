import { and, eq, ne, sql, type AnyColumn } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import {
  conversations,
  organizations,
  type Conversation,
  type ConversationCloser,
  type ConversationStatus,
  type HandoffReason,
  type Locale,
} from '../../database/schema/index.js';
import { scoped, type ScopedChanges } from '../../database/scoped.js';

export type TransitionTarget =
  | { to: 'ai' }
  | { to: 'waiting'; reason?: HandoffReason }
  | { to: 'assigned'; assignedTo: string }
  | { to: 'closed'; closedBy: ConversationCloser };

export type TransitionInput = TransitionTarget & {
  conversationId: string;
  from: ConversationStatus;
  now: Date;
};

export interface NewVisitorConversation {
  visitorId: string;
  locale: Locale;
  pageUrl?: string;
  now: Date;
}

const keepFirst = (column: AnyColumn, now: Date) =>
  sql<Date>`coalesce(${column}, ${now.toISOString()}::timestamptz)`;

const targetChanges = (
  target: TransitionTarget,
  now: Date,
): ScopedChanges<typeof conversations> => {
  switch (target.to) {
    case 'ai':
      return { assignedTo: null, assignedAt: null };
    case 'waiting':
      return {
        assignedTo: null,
        assignedAt: null,
        handoffAt: now,
        firstHandoffAt: keepFirst(conversations.firstHandoffAt, now),
        ...(target.reason === undefined ? {} : { handoffReason: target.reason }),
      };
    case 'assigned':
      return {
        assignedTo: target.assignedTo,
        assignedAt: now,
        firstAssignedAt: keepFirst(conversations.firstAssignedAt, now),
      };
    case 'closed':
      return { closedAt: now, closedBy: target.closedBy };
  }
};

export const findOpenForVisitor = async (
  db: Database,
  organizationId: string,
  visitorId: string,
): Promise<Conversation | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    conversations,
    and(eq(conversations.visitorId, visitorId), ne(conversations.status, 'closed')),
  );
  return row;
};

export const findConversationById = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<Conversation | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    conversations,
    eq(conversations.id, conversationId),
  );
  return row;
};

export const findOrganizationDefaultLocale = async (
  db: Database,
  organizationId: string,
): Promise<Locale> => {
  const [row] = await db
    .select({ defaultLocale: organizations.defaultLocale })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return row?.defaultLocale ?? 'en';
};

export const findConversationOrganization = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<string | undefined> => {
  const [row] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(scoped(db, organizationId).within(conversations, eq(conversations.id, conversationId)))
    .limit(1);
  return row ? organizationId : undefined;
};

export const createForVisitor = async (
  db: Database,
  organizationId: string,
  { visitorId, locale, pageUrl, now }: NewVisitorConversation,
): Promise<Conversation> => {
  const [row] = await scoped(db, organizationId).insert(conversations, [
    {
      id: uuidv7(),
      visitorId,
      status: 'ai',
      locale,
      pageUrl: pageUrl ?? null,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    },
  ]);
  if (!row) throw new Error('Conversation insert returned no row');
  return row;
};

export const transition = async (
  db: Database,
  organizationId: string,
  input: TransitionInput,
): Promise<Conversation | null> => {
  const { conversationId, from, now, ...target } = input;
  const [row] = await scoped(db, organizationId).update(
    conversations,
    { status: target.to, updatedAt: now, ...targetChanges(target, now) },
    and(eq(conversations.id, conversationId), eq(conversations.status, from)),
  );
  return row ?? null;
};

export const lockConversationStatus = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<ConversationStatus | undefined> => {
  const [row] = await db
    .select({ status: conversations.status })
    .from(conversations)
    .where(scoped(db, organizationId).within(conversations, eq(conversations.id, conversationId)))
    .for('update');
  return row?.status;
};

export const touchLastMessage = async (
  db: Database,
  organizationId: string,
  conversationId: string,
  now: Date,
): Promise<void> => {
  await scoped(db, organizationId).update(
    conversations,
    { lastMessageAt: now, updatedAt: now },
    eq(conversations.id, conversationId),
  );
};
