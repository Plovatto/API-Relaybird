import type { Logger } from 'pino';
import type { Database } from '../../database/client.js';
import type { Citation, Message } from '../../database/schema/index.js';
import { STAFF_EVENTS } from '../../sockets/staff-contracts.js';
import {
  createConversationEvents,
  type ConversationChange,
  type ConversationRealtime,
} from './conversation-events.js';
import { toStaffMessage } from './staff-conversation-detail.mapper.js';
import { findConversationSummary } from './staff-conversations.repository.js';

export interface VisitorChangeEventsDeps {
  db: Database;
  logger: Logger;
  realtime: ConversationRealtime;
}

export const createVisitorChangeEvents = ({ db, logger, realtime }: VisitorChangeEventsDeps) => {
  const events = createConversationEvents(realtime);

  const conversationChanged = async (
    organizationId: string,
    conversationId: string,
    change: ConversationChange,
  ): Promise<void> => {
    try {
      const summary = await findConversationSummary(db, organizationId, conversationId);
      if (summary) events.conversationChanged(organizationId, summary, change);
    } catch (error) {
      logger.error(
        { errorName: error instanceof Error ? error.name : 'unknown' },
        'staff conversation publish failed',
      );
    }
  };

  const messageStored = (message: Message, citations: readonly Citation[] = []): void => {
    realtime.publishToConversation(
      message.conversationId,
      STAFF_EVENTS.messageNew,
      toStaffMessage({ message, author: null, citations: [...citations] }),
    );
  };

  const messageDelta = (conversationId: string, messageId: string, text: string): void => {
    realtime.publishToConversation(conversationId, STAFF_EVENTS.messageDelta, {
      conversationId,
      messageId,
      text,
    });
  };

  return { conversationChanged, messageStored, messageDelta };
};

export type VisitorChangeEvents = ReturnType<typeof createVisitorChangeEvents>;
