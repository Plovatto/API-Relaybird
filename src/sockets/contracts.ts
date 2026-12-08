import { z } from '../lib/zod.js';

export const STAFF_NAMESPACE = '/staff';

export const ORG_JOIN_EVENT = 'org:join';

export const MEMBER_REMOVED_EVENT = 'member:removed';

export const SOCKET_ACK_ERROR_CODES = [
  'VALIDATION_FAILED',
  'NOT_FOUND',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export const OrgJoinPayloadSchema = z.object({ orgId: z.uuid() });

export const MemberRemovedPayloadSchema = z.object({ orgId: z.uuid() });

export type OrgJoinPayload = z.infer<typeof OrgJoinPayloadSchema>;

export const SocketAckSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: z.enum(SOCKET_ACK_ERROR_CODES) }),
]);

export type SocketAck = z.infer<typeof SocketAckSchema>;

export type SocketAckErrorCode = (typeof SOCKET_ACK_ERROR_CODES)[number];

export const organizationRoom = (orgId: string): string => `org:${orgId}`;

export const userRoom = (userId: string): string => `user:${userId}`;

export const sessionRoom = (sessionId: string): string => `session:${sessionId}`;

export const ORGANIZATION_ROOM_PREFIX = 'org:';

export interface SocketEventContract {
  namespace: string;
  direction: 'client-to-server' | 'server-to-client';
  description: string;
  payload: z.ZodType;
  ack?: z.ZodType;
}

export const socketEventContracts: Readonly<Record<string, SocketEventContract>> = {
  [ORG_JOIN_EVENT]: {
    namespace: STAFF_NAMESPACE,
    direction: 'client-to-server',
    description:
      'Joins the room of one organization the user belongs to and leaves the previous one. Answers NOT_FOUND for a non-member or deleted organization.',
    payload: OrgJoinPayloadSchema,
    ack: SocketAckSchema,
  },
  [MEMBER_REMOVED_EVENT]: {
    namespace: STAFF_NAMESPACE,
    direction: 'server-to-client',
    description:
      'Sent to every socket of a user who was removed from an organization or left it. The sockets are removed from that organization room right after.',
    payload: MemberRemovedPayloadSchema,
  },
};
