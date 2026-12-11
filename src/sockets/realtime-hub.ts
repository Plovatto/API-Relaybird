import type { Logger } from 'pino';
import {
  MEMBER_REMOVED_EVENT,
  conversationRoom,
  isStaffConversationEvent,
  organizationRoom,
  sessionRoom,
  staffServerPayloadSchema,
  userRoom,
} from './contracts.js';
import { checkOutboundPayload } from './outbound-payload.js';
import type { RecoveryGuard } from './recovery-guard.js';
import type { StaffNamespace, StaffSocket } from './realtime-server.js';
import type { VisitorHub } from './visitor-namespace.js';

export interface SocketCounts {
  staff: number;
  visitor: number;
}

export interface RealtimeHub {
  publishToOrganization(orgId: string, event: string, payload: unknown): void;
  publishToConversation(conversationId: string, event: string, payload: unknown): void;
  publishToVisitor(visitorId: string, event: string, payload: unknown): void;
  countOrganizationSockets(orgId: string): number;
  countOnlineMembers(orgId: string): number;
  countSockets(): SocketCounts;
  disconnectSessions(sessionIds: readonly string[]): void;
  detachMember(userId: string, orgId: string): void;
  closeOrganization(orgId: string): void;
  disconnectVisitors(orgId: string): void;
}

export const noopRealtimeHub: RealtimeHub = {
  publishToOrganization: () => undefined,
  publishToConversation: () => undefined,
  publishToVisitor: () => undefined,
  countOrganizationSockets: () => 0,
  countOnlineMembers: () => 0,
  countSockets: () => ({ staff: 0, visitor: 0 }),
  disconnectSessions: () => undefined,
  detachMember: () => undefined,
  closeOrganization: () => undefined,
  disconnectVisitors: () => undefined,
};

export interface LateBoundRealtimeHub extends RealtimeHub {
  bind(target: RealtimeHub): void;
}

export const createLateBoundRealtimeHub = (): LateBoundRealtimeHub => {
  let target: RealtimeHub = noopRealtimeHub;
  return {
    publishToOrganization: (orgId, event, payload) => {
      target.publishToOrganization(orgId, event, payload);
    },
    publishToConversation: (conversationId, event, payload) => {
      target.publishToConversation(conversationId, event, payload);
    },
    publishToVisitor: (visitorId, event, payload) => {
      target.publishToVisitor(visitorId, event, payload);
    },
    countOrganizationSockets: (orgId) => target.countOrganizationSockets(orgId),
    countOnlineMembers: (orgId) => target.countOnlineMembers(orgId),
    countSockets: () => target.countSockets(),
    disconnectSessions: (sessionIds) => {
      target.disconnectSessions(sessionIds);
    },
    detachMember: (userId, orgId) => {
      target.detachMember(userId, orgId);
    },
    closeOrganization: (orgId) => {
      target.closeOrganization(orgId);
    },
    disconnectVisitors: (orgId) => {
      target.disconnectVisitors(orgId);
    },
    bind: (next) => {
      target = next;
    },
  };
};

export interface NamespaceRealtimeHubDeps {
  logger: Logger;
  endMembership: (socket: StaffSocket) => void;
  recoveryGuard: RecoveryGuard;
}

export const createNamespaceRealtimeHub = (
  namespace: StaffNamespace,
  visitors: VisitorHub,
  { logger, endMembership, recoveryGuard }: NamespaceRealtimeHubDeps,
): RealtimeHub => {
  const endMemberships = (matches: (socket: StaffSocket) => boolean): void => {
    for (const socket of namespace.sockets.values()) {
      if (matches(socket)) endMembership(socket);
    }
  };

  return {
    publishToOrganization: (orgId, event, payload) => {
      if (!isStaffConversationEvent(event)) {
        namespace.to(organizationRoom(orgId)).emit(event, payload);
        return;
      }
      const checked = checkOutboundPayload(
        logger,
        'staff',
        staffServerPayloadSchema(event),
        event,
        payload,
      );
      if (checked.ok) namespace.to(organizationRoom(orgId)).emit(event, checked.data);
    },
    publishToConversation: (conversationId, event, payload) => {
      const checked = checkOutboundPayload(
        logger,
        'staff',
        staffServerPayloadSchema(event),
        event,
        payload,
      );
      if (checked.ok) namespace.to(conversationRoom(conversationId)).emit(event, checked.data);
    },
    publishToVisitor: (visitorId, event, payload) => {
      visitors.publishToVisitor(visitorId, event, payload);
    },
    countOrganizationSockets: (orgId) =>
      namespace.adapter.rooms.get(organizationRoom(orgId))?.size ?? 0,
    countOnlineMembers: () => 0,
    countSockets: () => ({ staff: namespace.sockets.size, visitor: visitors.countSockets() }),
    disconnectSessions: (sessionIds) => {
      if (sessionIds.length === 0) return;
      recoveryGuard.revokeSessions(sessionIds);
      namespace.in(sessionIds.map(sessionRoom)).disconnectSockets(true);
    },
    detachMember: (userId, orgId) => {
      recoveryGuard.revokeMember(userId, orgId);
      const sockets = namespace.in(userRoom(userId));
      sockets.emit(MEMBER_REMOVED_EVENT, { orgId });
      sockets.socketsLeave(organizationRoom(orgId));
      endMemberships(
        (socket) =>
          socket.data.auth.userId === userId && socket.data.membership?.organizationId === orgId,
      );
    },
    closeOrganization: (orgId) => {
      recoveryGuard.revokeOrganization(orgId);
      const room = organizationRoom(orgId);
      namespace.in(room).socketsLeave(room);
      endMemberships((socket) => socket.data.membership?.organizationId === orgId);
      visitors.disconnectVisitors(orgId);
    },
    disconnectVisitors: (orgId) => {
      visitors.disconnectVisitors(orgId);
    },
  };
};
