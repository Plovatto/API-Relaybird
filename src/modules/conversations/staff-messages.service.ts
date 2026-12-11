import type { Logger } from 'pino';
import { can } from '../../config/permissions.js';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import type {
  StaffAckErrorCode,
  StaffMessageSendAck,
  StaffMessageSendPayload,
} from '../../sockets/staff-contracts.js';
import type { StaffMessageInput } from '../../sockets/staff-port.js';
import { findActiveMembership } from '../organizations/organizations.repository.js';
import { createConversationEvents, type ConversationRealtime } from './conversation-events.js';
import { conversationsMessages } from './conversations.messages.js';
import { touchLastMessage } from './conversations.repository.js';
import { findMessageByClientId, insertAgentMessage } from './messages.repository.js';
import type { StaffMessageRow } from './staff-conversation-detail.repository.js';
import { toStaffMessage } from './staff-conversation-detail.mapper.js';
import { findConversationSummary } from './staff-conversations.repository.js';
import { findMemberDisplayName, lockConversation } from './staff-transitions.repository.js';

export interface StaffMessagesDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  realtime: ConversationRealtime;
}

export interface StaffMessageRequest {
  organizationId: string;
  conversationId: string;
  userId: string;
  message: Pick<StaffMessageSendPayload, 'content' | 'isInternalNote' | 'clientId'>;
}

const notFound = (): AppError => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const ACK_CODES: ReadonlySet<string> = new Set<StaffAckErrorCode>([
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'FORBIDDEN',
  'CONVERSATION_CLOSED',
]);

const toAckCode = (error: unknown): StaffAckErrorCode => {
  if (error instanceof AppError && ACK_CODES.has(error.code))
    return error.code as StaffAckErrorCode;
  return 'INTERNAL_ERROR';
};

export const createStaffMessagesService = ({ db, clock, logger, realtime }: StaffMessagesDeps) => {
  const events = createConversationEvents(realtime);

  const store = async ({
    organizationId,
    conversationId,
    userId,
    message,
  }: StaffMessageRequest) => {
    const membership = await findActiveMembership(db, organizationId, userId);
    if (!membership || !can(membership.role, 'conversations:handle')) {
      throw membership ? new AppError(403, 'FORBIDDEN', messages.FORBIDDEN) : notFound();
    }
    const { membershipId } = membership;
    return db.transaction(async (tx) => {
      const locked = await lockConversation(tx, organizationId, conversationId);
      if (!locked) throw notFound();
      const existing = await findMessageByClientId(
        tx,
        organizationId,
        conversationId,
        message.clientId,
      );
      if (existing) {
        if (existing.authorType !== 'agent' || existing.authorMembershipId !== membershipId) {
          throw new AppError(400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED);
        }
        return { row: existing, membershipId, visitorId: locked.visitorId, created: false };
      }
      if (locked.status === 'closed') {
        throw new AppError(409, 'CONVERSATION_CLOSED', conversationsMessages.CONVERSATION_CLOSED);
      }
      if (
        !message.isInternalNote &&
        (locked.status !== 'assigned' || locked.assignedTo !== membershipId)
      ) {
        throw new AppError(403, 'FORBIDDEN', messages.FORBIDDEN);
      }
      const now = clock();
      const row = await insertAgentMessage(tx, organizationId, {
        conversationId,
        clientId: message.clientId,
        content: message.content,
        isInternalNote: message.isInternalNote,
        authorMembershipId: membershipId,
        now,
      });
      await touchLastMessage(tx, organizationId, conversationId, now);
      return { row, membershipId, visitorId: locked.visitorId, created: true };
    });
  };

  const send = async (request: StaffMessageRequest) => {
    const { organizationId, conversationId } = request;
    const { row, membershipId, visitorId, created } = await store(request);
    const displayName = await findMemberDisplayName(db, organizationId, membershipId);
    const staffRow: StaffMessageRow = {
      message: row,
      author: displayName === null ? null : { membershipId, displayName },
      citations: [],
    };
    if (created) {
      const summary = await findConversationSummary(db, organizationId, conversationId);
      events.messageStored({ id: conversationId, visitorId }, staffRow);
      if (summary) events.conversationChanged(organizationId, summary, 'message');
    }
    return { message: toStaffMessage(staffRow) };
  };

  const handleSocketMessage = async ({
    member,
    message,
  }: StaffMessageInput): Promise<StaffMessageSendAck> => {
    try {
      const { conversationId, ...body } = message;
      const sent = await send({
        organizationId: member.organizationId,
        conversationId,
        userId: member.userId,
        message: body,
      });
      return { ok: true, ...sent };
    } catch (error) {
      if (!(error instanceof AppError)) {
        logger.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'staff message failed',
        );
      }
      return { ok: false, code: toAckCode(error) };
    }
  };

  return { send, handleSocketMessage };
};

export type StaffMessagesService = ReturnType<typeof createStaffMessagesService>;
