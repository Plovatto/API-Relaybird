import type { Conversation } from '../../database/schema/index.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import { STAFF_EVENTS, type CONVERSATION_UPSERT_CHANGES } from '../../sockets/staff-contracts.js';
import { VISITOR_EVENTS } from '../../sockets/visitor-contracts.js';
import { toStaffMessage } from './staff-conversation-detail.mapper.js';
import type { StaffMessageRow } from './staff-conversation-detail.repository.js';
import type { ConversationSummary } from './staff-conversation.mapper.js';
import { agentFirstName, presentVisitorMessage } from './visitor-message.js';

export type ConversationChange = (typeof CONVERSATION_UPSERT_CHANGES)[number];

type EventTarget = Pick<Conversation, 'id' | 'visitorId'>;

export type ConversationRealtime = Pick<
  RealtimeHub,
  'publishToOrganization' | 'publishToConversation' | 'publishToVisitor'
>;

export const createConversationEvents = (realtime: ConversationRealtime) => ({
  conversationChanged: (
    organizationId: string,
    summary: ConversationSummary,
    change: ConversationChange,
  ): void => {
    realtime.publishToOrganization(organizationId, STAFF_EVENTS.conversationUpsert, {
      ...summary,
      change,
    });
  },

  conversationDeleted: (organizationId: string, conversationId: string): void => {
    realtime.publishToOrganization(organizationId, STAFF_EVENTS.conversationDeleted, {
      conversationId,
    });
  },

  messageStored: (conversation: EventTarget, row: StaffMessageRow): void => {
    realtime.publishToConversation(conversation.id, STAFF_EVENTS.messageNew, toStaffMessage(row));
    if (row.message.isInternalNote) return;
    realtime.publishToVisitor(
      conversation.visitorId,
      VISITOR_EVENTS.messageNew,
      presentVisitorMessage(row.message, { agentDisplayName: row.author?.displayName ?? null }),
    );
  },

  visitorStatus: (
    conversation: Pick<Conversation, 'visitorId' | 'status'>,
    agentDisplayName: string | null,
  ): void => {
    const agentName = agentFirstName(agentDisplayName);
    realtime.publishToVisitor(conversation.visitorId, VISITOR_EVENTS.conversationStatus, {
      status: conversation.status,
      ...(conversation.status === 'assigned' && agentName !== null ? { agentName } : {}),
    });
  },
});
