import { ANSWER_OUTCOMES } from '../config/assistant.js';
import {
  CONVERSATION_CLOSERS,
  CONVERSATION_STATUSES,
  HANDOFF_REASONS,
} from '../database/schema/conversations.js';
import {
  MESSAGE_AUTHOR_TYPES,
  MESSAGE_FEEDBACK_VALUES,
  MESSAGE_STATUSES,
} from '../database/schema/messages.js';
import { LOCALES } from '../database/schema/users.js';
import { z } from '../lib/zod.js';
import type { SocketEventContracts } from './contracts.js';

export const STAFF_EVENTS = {
  conversationUpsert: 'conversation:upsert',
  conversationDeleted: 'conversation:deleted',
  conversationOpen: 'conversation:open',
  conversationLeave: 'conversation:leave',
  messageNew: 'message:new',
  messageDelta: 'message:delta',
  messageSend: 'message:send',
  typing: 'typing',
  conversationSeen: 'conversation:seen',
  presenceSet: 'presence:set',
  presenceUpdate: 'presence:update',
} as const;

export const STAFF_ACK_ERROR_CODES = [
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'FORBIDDEN',
  'CONVERSATION_CLOSED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export const CONVERSATION_UPSERT_CHANGES = [
  'created',
  'message',
  'queued',
  'assigned',
  'released',
  'returned',
  'closed',
  'contact',
] as const;

const PRESENCE_CHOICES = ['online', 'away'] as const;

const PRESENCE_STATUSES = ['online', 'away', 'offline'] as const;

const STAFF_MESSAGE_MAX_LENGTH = 4000;

const StaffMemberRefSchema = z.strictObject({
  membershipId: z.uuid(),
  displayName: z.string(),
});

const StaffMessageCitationSchema = z.strictObject({
  ordinal: z.number().int().positive(),
  documentId: z.uuid().nullable(),
  documentTitle: z.string(),
  snippet: z.string(),
  sourceUrl: z.string().nullable(),
  score: z.number(),
});

export const ConversationSummarySchema = z
  .strictObject({
    id: z.uuid(),
    status: z.enum(CONVERSATION_STATUSES),
    locale: z.enum(LOCALES),
    createdAt: z.iso.datetime(),
    lastMessageAt: z.iso.datetime(),
    visitor: z.strictObject({
      id: z.uuid(),
      name: z.string().nullable(),
      hasContact: z.boolean(),
    }),
    assignee: StaffMemberRefSchema.nullable(),
    handoffReason: z.enum(HANDOFF_REASONS).nullable(),
    handoffAt: z.iso.datetime().nullable(),
    assignedAt: z.iso.datetime().nullable(),
    closedAt: z.iso.datetime().nullable(),
    closedBy: z.enum(CONVERSATION_CLOSERS).nullable(),
    lastMessage: z
      .strictObject({
        authorType: z.enum(MESSAGE_AUTHOR_TYPES),
        preview: z.string().max(140),
        createdAt: z.iso.datetime(),
      })
      .nullable(),
  })
  .openapi('ConversationSummary');

export const StaffMessageSchema = z
  .strictObject({
    id: z.uuid(),
    conversationId: z.uuid(),
    authorType: z.enum(MESSAGE_AUTHOR_TYPES),
    author: StaffMemberRefSchema.nullable(),
    isInternalNote: z.boolean(),
    content: z.string(),
    status: z.enum(MESSAGE_STATUSES),
    outcome: z.enum(ANSWER_OUTCOMES).nullable(),
    feedback: z.enum(MESSAGE_FEEDBACK_VALUES).nullable(),
    clientId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    citations: z.array(StaffMessageCitationSchema),
  })
  .openapi('StaffMessage');

const ConversationUpsertPayloadSchema = z.strictObject({
  ...ConversationSummarySchema.shape,
  change: z.enum(CONVERSATION_UPSERT_CHANGES),
});

export const ConversationRefPayloadSchema = z.strictObject({ conversationId: z.uuid() });

const MessageDeltaPayloadSchema = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  text: z.string(),
});

export const MessageSendPayloadSchema = z.strictObject({
  conversationId: z.uuid(),
  content: z.string().trim().min(1).max(STAFF_MESSAGE_MAX_LENGTH),
  isInternalNote: z.boolean(),
  clientId: z.string().min(1).max(100),
});

export const TypingClientPayloadSchema = z.strictObject({
  conversationId: z.uuid(),
  isTyping: z.boolean(),
});

const TypingPayloadSchema = z.strictObject({
  conversationId: z.uuid(),
  isTyping: z.boolean(),
  by: z.enum(['visitor', 'agent']),
  membershipId: z.uuid().nullable(),
});

const ConversationSeenPayloadSchema = z.strictObject({
  conversationId: z.uuid(),
  seenAt: z.iso.datetime(),
});

export const PresenceSetPayloadSchema = z.strictObject({ status: z.enum(PRESENCE_CHOICES) });

const PresenceUpdatePayloadSchema = z.strictObject({
  membershipId: z.uuid(),
  status: z.enum(PRESENCE_STATUSES),
});

const staffAckFailure = z.strictObject({
  ok: z.literal(false),
  code: z.enum(STAFF_ACK_ERROR_CODES),
});

export const StaffAckSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true) }),
  staffAckFailure,
]);

export const StaffMessageSendAckSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), message: StaffMessageSchema }),
  staffAckFailure,
]);

export type StaffMessageSendPayload = z.infer<typeof MessageSendPayloadSchema>;

export type StaffAck = z.infer<typeof StaffAckSchema>;

export type StaffMessageSendAck = z.infer<typeof StaffMessageSendAckSchema>;

export type StaffAckErrorCode = (typeof STAFF_ACK_ERROR_CODES)[number];

export const staffConversationEventContracts: SocketEventContracts = {
  [STAFF_EVENTS.conversationUpsert]: {
    direction: 'server-to-client',
    description:
      'Sent to the organization room whenever a conversation is created, receives a message or changes status, assignee or contact. change says why.',
    payload: ConversationUpsertPayloadSchema,
  },
  [STAFF_EVENTS.conversationDeleted]: {
    direction: 'server-to-client',
    description:
      'Sent to the organization room after a closed conversation was deleted, so open lists drop it.',
    payload: ConversationRefPayloadSchema,
  },
  [STAFF_EVENTS.conversationOpen]: {
    direction: 'client-to-server',
    description:
      'Joins the room of one conversation of the joined organization (at most 20 per socket). Answers NOT_FOUND for another organization or an unknown conversation.',
    payload: ConversationRefPayloadSchema,
    ack: StaffAckSchema,
  },
  [STAFF_EVENTS.conversationLeave]: {
    direction: 'client-to-server',
    description: 'Leaves the room of one conversation.',
    payload: ConversationRefPayloadSchema,
    ack: StaffAckSchema,
  },
  [STAFF_EVENTS.messageNew]: {
    direction: 'server-to-client',
    description:
      'A stored message of an open conversation, internal notes included. AI answers arrive with the id their deltas used.',
    payload: StaffMessageSchema,
  },
  [STAFF_EVENTS.messageDelta]: {
    direction: 'server-to-client',
    description: 'One part of an AI answer that is still being generated.',
    payload: MessageDeltaPayloadSchema,
  },
  [STAFF_EVENTS.messageSend]: {
    direction: 'client-to-server',
    description:
      'Sends an agent reply or an internal note. The ack carries the stored message or an error code; the same rules apply as the REST route, and RATE_LIMITED applies above 60 per minute per user.',
    payload: MessageSendPayloadSchema,
    ack: StaffMessageSendAckSchema,
  },
  [STAFF_EVENTS.typing]: {
    direction: 'both',
    description:
      'An agent sends { conversationId, isTyping } (at most one per 2 seconds per socket, extra events are dropped); the server sends who is typing to the conversation room.',
    payload: TypingPayloadSchema,
    clientPayload: TypingClientPayloadSchema,
  },
  [STAFF_EVENTS.conversationSeen]: {
    direction: 'server-to-client',
    description: 'The visitor has seen the conversation up to seenAt.',
    payload: ConversationSeenPayloadSchema,
  },
  [STAFF_EVENTS.presenceSet]: {
    direction: 'client-to-server',
    description: 'Sets the chosen presence of the member: online or away.',
    payload: PresenceSetPayloadSchema,
    ack: StaffAckSchema,
  },
  [STAFF_EVENTS.presenceUpdate]: {
    direction: 'server-to-client',
    description:
      'Sent to the organization room when the presence of a member changes; offline comes 2 minutes after the last socket closed.',
    payload: PresenceUpdatePayloadSchema,
  },
};
