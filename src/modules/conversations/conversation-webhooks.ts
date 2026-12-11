import type { Database } from '../../database/client.js';
import type { Conversation, Message } from '../../database/schema/index.js';
import { emitWebhookEvent, type WebhookEventsPort } from '../webhooks/index.js';
import { findConversationById, findOrganizationDefaultLocale } from './conversations.repository.js';
import { findMemberDisplayName } from './staff-transitions.repository.js';

interface ConversationWebhooksDeps {
  db: Database;
  webhooks: WebhookEventsPort;
  webOrigin: string;
}

interface CapturedContact {
  conversationId: string;
  visitorId: string;
  name: string | null;
  email: string;
  consentAt: Date;
}

export interface ConversationWebhooks {
  created(conversation: Conversation): Promise<void>;
  handoffRequested(organizationId: string, conversationId: string): Promise<void>;
  assigned(organizationId: string, conversationId: string): Promise<void>;
  closed(organizationId: string, conversationId: string): Promise<void>;
  visitorMessage(
    organizationId: string,
    conversationId: string,
    message: Pick<Message, 'id' | 'content' | 'createdAt'>,
  ): Promise<void>;
  contactCaptured(organizationId: string, contact: CapturedContact): Promise<void>;
}

export const noopConversationWebhooks: ConversationWebhooks = {
  created: () => Promise.resolve(),
  handoffRequested: () => Promise.resolve(),
  assigned: () => Promise.resolve(),
  closed: () => Promise.resolve(),
  visitorMessage: () => Promise.resolve(),
  contactCaptured: () => Promise.resolve(),
};

const present = <T>(value: T | null | undefined, field: string): T => {
  if (value === null || value === undefined) throw new Error(`missing ${field}`);
  return value;
};

export const createConversationWebhooks = ({
  db,
  webhooks,
  webOrigin,
}: ConversationWebhooksDeps): ConversationWebhooks => {
  const load = async (organizationId: string, conversationId: string): Promise<Conversation> =>
    present(await findConversationById(db, organizationId, conversationId), 'conversation');

  const inboxUrl = async (organizationId: string, conversationId: string): Promise<string> => {
    const locale = await findOrganizationDefaultLocale(db, organizationId);
    return `${webOrigin}/${locale}/app/inbox?c=${conversationId}`;
  };

  return {
    created: (conversation) =>
      emitWebhookEvent(webhooks, conversation.organizationId, 'conversation.created', () => ({
        conversationId: conversation.id,
        visitorId: conversation.visitorId,
        locale: conversation.locale,
        pageUrl: conversation.pageUrl,
        createdAt: conversation.createdAt.toISOString(),
      })),

    handoffRequested: (organizationId, conversationId) =>
      emitWebhookEvent(webhooks, organizationId, 'conversation.handoff_requested', async () => {
        const conversation = await load(organizationId, conversationId);
        return {
          conversationId,
          reason: present(conversation.handoffReason, 'handoff reason'),
          locale: conversation.locale,
          pageUrl: conversation.pageUrl,
          handoffAt: present(conversation.handoffAt, 'handoff time').toISOString(),
          inboxUrl: await inboxUrl(organizationId, conversationId),
        };
      }),

    assigned: (organizationId, conversationId) =>
      emitWebhookEvent(webhooks, organizationId, 'conversation.assigned', async () => {
        const conversation = await load(organizationId, conversationId);
        const membershipId = present(conversation.assignedTo, 'assignee');
        return {
          conversationId,
          assignee: {
            membershipId,
            displayName: (await findMemberDisplayName(db, organizationId, membershipId)) ?? '',
          },
          assignedAt: present(conversation.assignedAt, 'assignment time').toISOString(),
          inboxUrl: await inboxUrl(organizationId, conversationId),
        };
      }),

    closed: (organizationId, conversationId) =>
      emitWebhookEvent(webhooks, organizationId, 'conversation.closed', async () => {
        const conversation = await load(organizationId, conversationId);
        return {
          conversationId,
          closedBy: present(conversation.closedBy, 'closer'),
          closedAt: present(conversation.closedAt, 'close time').toISOString(),
        };
      }),

    visitorMessage: (organizationId, conversationId, { id, content, createdAt }) =>
      emitWebhookEvent(webhooks, organizationId, 'message.created', () => ({
        conversationId,
        messageId: id,
        content,
        createdAt: createdAt.toISOString(),
      })),

    contactCaptured: (organizationId, { consentAt, ...contact }) =>
      emitWebhookEvent(webhooks, organizationId, 'contact.captured', () => ({
        ...contact,
        consentAt: consentAt.toISOString(),
      })),
  };
};
