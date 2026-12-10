import { VISITOR_CONVERSATION_MESSAGES } from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import type { Conversation } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import { getAssistantSettings } from '../assistant/assistant.service.js';
import type { VisitorContext } from '../widget/visitor-auth.js';
import { isFallback, isRateable } from './answer-outcomes.js';
import { listCitationsForMessages } from './citations.repository.js';
import type { ConversationsService } from './conversations.service.js';
import {
  listVisitorConversationMessages,
  setVisitorFeedback,
  type VisitorConversationMessage,
} from './messages.repository.js';
import { presentVisitorMessage } from './visitor-message.js';
import type {
  WidgetConversationResponse,
  WidgetFeedbackBody,
  WidgetFeedbackResponse,
} from './widget-messages.model.js';

export interface VisitorActionsDeps {
  db: Database;
  conversations: ConversationsService;
  realtime: Pick<RealtimeHub, 'publishToVisitor' | 'countOrganizationSockets'>;
}

const lastFallbackAnswerId = (rows: readonly VisitorConversationMessage[]): string | undefined => {
  const answers = rows.filter(({ message }) => message.authorType === 'ai');
  const last = answers.at(-1)?.message;
  const previous = answers.at(-2)?.message;
  if (last === undefined || last.id !== rows.at(-1)?.message.id) return undefined;
  return isFallback(last.outcome) && isFallback(previous?.outcome ?? null) ? last.id : undefined;
};

export const createVisitorActionsService = ({ db, conversations }: VisitorActionsDeps) => {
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

  return { getConversation, rate };
};

export type VisitorActionsService = ReturnType<typeof createVisitorActionsService>;
