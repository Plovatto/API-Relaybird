import { VISITOR_LIMITS } from '../config/widget.js';
import { CONVERSATION_STATUSES } from '../database/schema/conversations.js';
import {
  MESSAGE_AUTHOR_TYPES,
  MESSAGE_FEEDBACK_VALUES,
  MESSAGE_STATUSES,
} from '../database/schema/messages.js';
import { z } from '../lib/zod.js';
import {
  SOCKET_ACK_ERROR_CODES,
  type SocketEventContract,
  type SocketEventContracts,
} from './contracts.js';

export const VISITOR_NAMESPACE = '/visitor';

export const VISITOR_EVENTS = {
  messageSend: 'message:send',
  messageNew: 'message:new',
  messageDelta: 'message:delta',
  messageDone: 'message:done',
  typing: 'typing',
  conversationStatus: 'conversation:status',
  conversationSeen: 'conversation:seen',
} as const;

export const FIRST_NAME_PATTERN = /^[\p{L}\p{M}'’-]{1,40}$/u;

export const VisitorHandshakeAuthSchema = z.object({
  token: z.string().max(256).optional(),
  publicKey: z.string().max(256).optional(),
  pageOrigin: z.string().max(VISITOR_LIMITS.pageUrlMaxLength).optional(),
});

export const VisitorMessageSendPayloadSchema = z.object({
  content: z.string().trim().min(1).max(VISITOR_LIMITS.messageMaxLength),
  clientId: z.string().min(1).max(100),
  pageUrl: z
    .url({ protocol: /^https?$/ })
    .max(VISITOR_LIMITS.pageUrlMaxLength)
    .optional(),
});

export type VisitorMessageSendPayload = z.infer<typeof VisitorMessageSendPayloadSchema>;

const VisitorCitationSchema = z.strictObject({
  ordinal: z.number().int().positive(),
  documentTitle: z.string(),
  snippet: z.string(),
  sourceUrl: z.string().nullable(),
});

export type VisitorCitation = z.infer<typeof VisitorCitationSchema>;

export const VisitorMessageSchema = z.strictObject({
  id: z.uuid(),
  conversationId: z.uuid(),
  authorType: z.enum(MESSAGE_AUTHOR_TYPES),
  authorName: z.string().regex(FIRST_NAME_PATTERN).nullable(),
  content: z.string(),
  status: z.enum(MESSAGE_STATUSES),
  citations: z.array(VisitorCitationSchema),
  offerHandoff: z.boolean(),
  canRate: z.boolean(),
  feedback: z.enum(MESSAGE_FEEDBACK_VALUES).nullable(),
  createdAt: z.iso.datetime(),
});

export type VisitorMessage = z.infer<typeof VisitorMessageSchema>;

const VisitorMessageDeltaPayloadSchema = z.strictObject({
  messageId: z.uuid(),
  text: z.string(),
});

export const VisitorTypingClientPayloadSchema = z.object({ isTyping: z.boolean() });

const VisitorTypingPayloadSchema = z.strictObject({
  isTyping: z.boolean(),
  by: z.enum(['ai', 'agent']),
});

export const VisitorConversationStatusPayloadSchema = z.strictObject({
  status: z.enum(CONVERSATION_STATUSES),
  agentName: z.string().regex(FIRST_NAME_PATTERN).optional(),
});

const VisitorConversationSeenPayloadSchema = z.strictObject({});

export const VisitorMessageSendAckSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), message: VisitorMessageSchema }),
  z.strictObject({
    ok: z.literal(false),
    code: z.enum(SOCKET_ACK_ERROR_CODES),
    retryAfterSeconds: z.number().int().positive().optional(),
  }),
]);

export type VisitorMessageSendAck = z.infer<typeof VisitorMessageSendAckSchema>;

export const visitorEventContracts: SocketEventContracts = {
  [VISITOR_EVENTS.messageSend]: {
    direction: 'client-to-server',
    description:
      'Sends one visitor message. The ack carries the stored message or an error code; RATE_LIMITED applies above 10 messages per minute per visitor, across its sockets and reconnections.',
    payload: VisitorMessageSendPayloadSchema,
    ack: VisitorMessageSendAckSchema,
  },
  [VISITOR_EVENTS.messageNew]: {
    direction: 'server-to-client',
    description:
      'A message of the visitor conversation without internal notes; agent authors show only their first name.',
    payload: VisitorMessageSchema,
  },
  [VISITOR_EVENTS.messageDelta]: {
    direction: 'server-to-client',
    description: 'One part of an AI answer that is still being generated.',
    payload: VisitorMessageDeltaPayloadSchema,
  },
  [VISITOR_EVENTS.messageDone]: {
    direction: 'server-to-client',
    description: 'The validated version of an AI answer with its sources.',
    payload: VisitorMessageSchema,
  },
  [VISITOR_EVENTS.typing]: {
    direction: 'both',
    description:
      'The visitor sends { isTyping } (at most one per 2 seconds per socket, extra events are dropped); the server sends who is typing.',
    payload: VisitorTypingPayloadSchema,
    clientPayload: VisitorTypingClientPayloadSchema,
  },
  [VISITOR_EVENTS.conversationStatus]: {
    direction: 'server-to-client',
    description: 'The conversation status changed; agentName is the first name of the agent.',
    payload: VisitorConversationStatusPayloadSchema,
  },
  [VISITOR_EVENTS.conversationSeen]: {
    direction: 'client-to-server',
    description:
      'The widget panel is open and visible: the open conversation is marked as seen by the visitor (at most one per 2 seconds per socket, extra events are dropped). The payload is empty.',
    payload: VisitorConversationSeenPayloadSchema,
  },
};

const isServerEvent = ({ direction }: SocketEventContract): boolean =>
  direction === 'server-to-client' || direction === 'both';

export const visitorServerPayloadSchema = (event: string): z.ZodType | undefined => {
  const contract = Object.hasOwn(visitorEventContracts, event)
    ? visitorEventContracts[event]
    : undefined;
  return contract && isServerEvent(contract) ? contract.payload : undefined;
};
