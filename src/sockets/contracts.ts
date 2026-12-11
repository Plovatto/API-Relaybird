import { DOCUMENT_ERROR_CODES, DOCUMENT_STATUSES } from '../database/schema/documents.js';
import { z } from '../lib/zod.js';
import { staffConversationEventContracts } from './staff-contracts.js';

export const STAFF_NAMESPACE = '/staff';

export const ORG_JOIN_EVENT = 'org:join';

export const MEMBER_REMOVED_EVENT = 'member:removed';
export const DOCUMENT_STATUS_EVENT = 'document:status';

export const SOCKET_ACK_ERROR_CODES = [
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export const OrgJoinPayloadSchema = z.object({ orgId: z.uuid() });

const MemberRemovedPayloadSchema = z.object({ orgId: z.uuid() });

export const DocumentStatusPayloadSchema = z.object({
  documentId: z.uuid(),
  status: z.enum(DOCUMENT_STATUSES),
  progress: z.number().int().min(0).max(100),
  errorCode: z.enum(DOCUMENT_ERROR_CODES).nullable(),
});

export type DocumentStatusPayload = z.infer<typeof DocumentStatusPayloadSchema>;

const SocketAckSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: z.enum(SOCKET_ACK_ERROR_CODES) }),
]);

export type SocketAck = z.infer<typeof SocketAckSchema>;

export type SocketAckErrorCode = (typeof SOCKET_ACK_ERROR_CODES)[number];

export const organizationRoom = (orgId: string): string => `org:${orgId}`;

export const userRoom = (userId: string): string => `user:${userId}`;

export const sessionRoom = (sessionId: string): string => `session:${sessionId}`;

export const conversationRoom = (conversationId: string): string => `conv:${conversationId}`;

export const visitorRoom = (visitorId: string): string => `visitor:${visitorId}`;

export const ORGANIZATION_ROOM_PREFIX = 'org:';

export const CONVERSATION_ROOM_PREFIX = 'conv:';

export interface SocketEventContract {
  direction: 'client-to-server' | 'server-to-client' | 'both';
  description: string;
  payload: z.ZodType;
  clientPayload?: z.ZodType;
  ack?: z.ZodType;
}

export type SocketEventContracts = Readonly<Record<string, SocketEventContract>>;

export const staffEventContracts: SocketEventContracts = {
  ...staffConversationEventContracts,
  [ORG_JOIN_EVENT]: {
    direction: 'client-to-server',
    description:
      'Joins the room of one organization the user belongs to and leaves the previous one. Answers NOT_FOUND for a non-member or deleted organization.',
    payload: OrgJoinPayloadSchema,
    ack: SocketAckSchema,
  },
  [MEMBER_REMOVED_EVENT]: {
    direction: 'server-to-client',
    description:
      'Sent to every socket of a user who was removed from an organization or left it. The sockets are removed from that organization room right after.',
    payload: MemberRemovedPayloadSchema,
  },
  [DOCUMENT_STATUS_EVENT]: {
    direction: 'server-to-client',
    description:
      'Sent to the organization room when a document is queued, starts processing, advances in whole 10 % steps while embedding, becomes ready or fails. errorCode is set only when the status is failed.',
    payload: DocumentStatusPayloadSchema,
  },
};

export const isStaffConversationEvent = (event: string): boolean =>
  Object.hasOwn(staffConversationEventContracts, event);

export const staffServerPayloadSchema = (event: string): z.ZodType | undefined => {
  const contract = isStaffConversationEvent(event)
    ? staffConversationEventContracts[event]
    : undefined;
  return contract && contract.direction !== 'client-to-server' ? contract.payload : undefined;
};
