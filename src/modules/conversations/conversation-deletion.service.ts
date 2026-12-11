import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { AuditService } from '../audit/index.js';
import { createConversationEvents, type ConversationRealtime } from './conversation-events.js';
import {
  countConversationMessages,
  deleteConversationRow,
  deleteVisitorWithoutConversations,
} from './conversation-deletion.repository.js';
import { conversationsMessages } from './conversations.messages.js';
import { lockConversation } from './staff-transitions.repository.js';

export interface ConversationDeletionActor {
  userId: string;
  ip: string | undefined;
}

export interface ConversationDeletionDeps {
  db: Database;
  audit: AuditService;
  realtime: ConversationRealtime;
}

export const createConversationDeletionService = ({
  db,
  audit,
  realtime,
}: ConversationDeletionDeps) => {
  const events = createConversationEvents(realtime);

  const remove = async (
    organizationId: string,
    conversationId: string,
    actor: ConversationDeletionActor,
  ): Promise<void> => {
    await db.transaction(async (tx) => {
      const locked = await lockConversation(tx, organizationId, conversationId);
      if (!locked) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
      if (locked.status !== 'closed') {
        throw new AppError(
          409,
          'CONVERSATION_NOT_CLOSED',
          conversationsMessages.CONVERSATION_NOT_CLOSED,
        );
      }
      const messageCount = await countConversationMessages(tx, organizationId, conversationId);
      await deleteConversationRow(tx, organizationId, conversationId);
      const visitorDeleted = await deleteVisitorWithoutConversations(
        tx,
        organizationId,
        locked.visitorId,
      );
      await audit.record(tx, {
        organizationId,
        type: 'conversation.deleted',
        actorUserId: actor.userId,
        targetType: 'conversation',
        targetId: conversationId,
        metadata: { messageCount, visitorDeleted },
        ...(actor.ip === undefined ? {} : { ip: actor.ip }),
      });
    });
    events.conversationDeleted(organizationId, conversationId);
  };

  return { remove };
};

export type ConversationDeletionService = ReturnType<typeof createConversationDeletionService>;
