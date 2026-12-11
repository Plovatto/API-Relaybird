import { VISITOR_CONVERSATION_MESSAGES } from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import type { Conversation, ConversationStatus } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { Clock } from '../../lib/clock.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import { VISITOR_EVENTS } from '../../sockets/visitor-contracts.js';
import { getAssistantSettings } from '../assistant/assistant.service.js';
import type { VisitorContext } from '../widget/visitor-auth.js';
import { saveVisitorContact } from '../widget/visitor.repository.js';
import { widgetPublicMessages } from '../widget/widget-public.messages.js';
import { isFallback, isRateable } from './answer-outcomes.js';
import { listCitationsForMessages } from './citations.repository.js';
import { invalidTransition } from './conversation.state.js';
import { noopConversationWebhooks, type ConversationWebhooks } from './conversation-webhooks.js';
import { lockConversationStatus } from './conversations.repository.js';
import type { ConversationsService } from './conversations.service.js';
import {
  listVisitorConversationMessages,
  setVisitorFeedback,
  type VisitorConversationMessage,
} from './messages.repository.js';
import { presentVisitorMessage } from './visitor-message.js';
import type {
  WidgetCloseResponse,
  WidgetContactBody,
  WidgetContactResponse,
  WidgetConversationResponse,
  WidgetFeedbackBody,
  WidgetFeedbackResponse,
  WidgetHandoffBody,
  WidgetHandoffResponse,
} from './widget-messages.model.js';

export interface VisitorActionsDeps {
  db: Database;
  clock: Clock;
  conversations: ConversationsService;
  realtime: Pick<RealtimeHub, 'publishToVisitor' | 'countOnlineMembers'>;
  webhooks?: ConversationWebhooks;
}

const conversationClosed = (): AppError =>
  new AppError(409, 'CONVERSATION_CLOSED', widgetPublicMessages.CONVERSATION_CLOSED);

const consentRequired = (): AppError =>
  new AppError(400, 'CONSENT_REQUIRED', widgetPublicMessages.CONSENT_REQUIRED);

const lastFallbackAnswerId = (rows: readonly VisitorConversationMessage[]): string | undefined => {
  const answers = rows.filter(({ message }) => message.authorType === 'ai');
  const last = answers.at(-1)?.message;
  const previous = answers.at(-2)?.message;
  if (last === undefined || last.id !== rows.at(-1)?.message.id) return undefined;
  return isFallback(last.outcome) && isFallback(previous?.outcome ?? null) ? last.id : undefined;
};

export const createVisitorActionsService = ({
  db,
  clock,
  conversations,
  realtime,
  webhooks = noopConversationWebhooks,
}: VisitorActionsDeps) => {
  const publishStatus = (visitorId: string, status: ConversationStatus): void => {
    realtime.publishToVisitor(visitorId, VISITOR_EVENTS.conversationStatus, { status });
  };

  const offeredHandoffId = async (
    conversation: Conversation,
    rows: readonly VisitorConversationMessage[],
  ): Promise<string | undefined> => {
    const candidate = conversation.status === 'ai' ? lastFallbackAnswerId(rows) : undefined;
    if (candidate === undefined) return undefined;
    const { handoffEnabled } = await getAssistantSettings(db, conversation.organizationId);
    return handoffEnabled ? candidate : undefined;
  };

  const getConversation = async ({
    organizationId,
    visitorId,
  }: VisitorContext): Promise<WidgetConversationResponse> => {
    const conversation = await conversations.findOpen(db, organizationId, visitorId);
    if (!conversation) return { conversation: null };
    const rows = await listVisitorConversationMessages(
      db,
      organizationId,
      conversation.id,
      VISITOR_CONVERSATION_MESSAGES,
    );
    const citations = await listCitationsForMessages(
      db,
      organizationId,
      rows.map(({ message }) => message.id),
    );
    const offeredId = await offeredHandoffId(conversation, rows);
    return {
      conversation: {
        id: conversation.id,
        status: conversation.status,
        messages: rows.map(({ message, agentDisplayName }) =>
          presentVisitorMessage(message, {
            agentDisplayName,
            citations: citations.filter(({ messageId }) => messageId === message.id),
            canRate: message.authorType === 'ai' && isRateable(message.outcome),
            offerHandoff: message.id === offeredId,
          }),
        ),
      },
    };
  };

  const rate = async (
    { organizationId, visitorId }: VisitorContext,
    { messageId, value }: WidgetFeedbackBody,
  ): Promise<WidgetFeedbackResponse> => {
    const row = await setVisitorFeedback(db, organizationId, visitorId, messageId, value);
    if (!row) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    return { messageId, value: row.feedback };
  };

  const requestHandoff = async (
    { organizationId, visitorId }: VisitorContext,
    { reason }: WidgetHandoffBody,
  ): Promise<WidgetHandoffResponse> => {
    const open = await conversations.findOpen(db, organizationId, visitorId);
    if (!open) throw conversationClosed();
    const { handoffEnabled } = await getAssistantSettings(db, organizationId);
    const announcement = await db.transaction(async (tx) => {
      const status = await lockConversationStatus(tx, organizationId, open.id);
      if (status === undefined || status === 'closed') throw conversationClosed();
      if (status !== 'ai') throw invalidTransition();
      await conversations.transition(tx, {
        organizationId,
        conversationId: open.id,
        from: 'ai',
        to: 'waiting',
        reason,
        handoffEnabled,
      });
      return conversations.recordSystemMessage(tx, organizationId, open.id, 'handoff_requested');
    });
    realtime.publishToVisitor(
      visitorId,
      VISITOR_EVENTS.messageNew,
      presentVisitorMessage(announcement),
    );
    publishStatus(visitorId, 'waiting');
    await webhooks.handoffRequested(organizationId, open.id);
    return {
      status: 'waiting',
      agentsOnline: realtime.countOnlineMembers(organizationId) > 0,
    };
  };

  const saveContact = async (
    { organizationId, visitorId }: VisitorContext,
    { name, email, consent }: WidgetContactBody,
  ): Promise<WidgetContactResponse> => {
    if (!consent) throw consentRequired();
    const open = await conversations.findOpen(db, organizationId, visitorId);
    if (!open) throw conversationClosed();
    if (open.status !== 'waiting') throw invalidTransition();
    const consentAt = clock();
    await saveVisitorContact(db, organizationId, visitorId, { name, email, consentAt });
    await webhooks.contactCaptured(organizationId, {
      conversationId: open.id,
      visitorId,
      name,
      email,
      consentAt,
    });
    return { saved: true };
  };

  const close = async ({
    organizationId,
    visitorId,
  }: VisitorContext): Promise<WidgetCloseResponse> => {
    const open = await conversations.findOpen(db, organizationId, visitorId);
    if (!open) throw conversationClosed();
    const announcement = await db.transaction(async (tx) => {
      const status = await lockConversationStatus(tx, organizationId, open.id);
      if (status === undefined || status === 'closed') throw conversationClosed();
      await conversations.transition(tx, {
        organizationId,
        conversationId: open.id,
        from: status,
        to: 'closed',
        closedBy: 'visitor',
        handoffEnabled: false,
      });
      return conversations.recordSystemMessage(tx, organizationId, open.id, 'closed_by_visitor');
    });
    realtime.publishToVisitor(
      visitorId,
      VISITOR_EVENTS.messageNew,
      presentVisitorMessage(announcement),
    );
    publishStatus(visitorId, 'closed');
    await webhooks.closed(organizationId, open.id);
    return { status: 'closed' };
  };

  return { getConversation, rate, requestHandoff, saveContact, close };
};

export type VisitorActionsService = ReturnType<typeof createVisitorActionsService>;
