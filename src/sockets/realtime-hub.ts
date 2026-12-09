import { MEMBER_REMOVED_EVENT, organizationRoom, sessionRoom, userRoom } from './contracts.js';
import type { StaffNamespace } from './realtime-server.js';

export interface RealtimeHub {
  publishToOrganization(orgId: string, event: string, payload: unknown): void;
  disconnectSessions(sessionIds: readonly string[]): void;
  detachMember(userId: string, orgId: string): void;
  closeOrganization(orgId: string): void;
  disconnectVisitors(orgId: string): void;
}

export const noopRealtimeHub: RealtimeHub = {
  publishToOrganization: () => undefined,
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

export const createNamespaceRealtimeHub = (namespace: StaffNamespace): RealtimeHub => ({
  publishToOrganization: (orgId, event, payload) => {
    namespace.to(organizationRoom(orgId)).emit(event, payload);
  },
  disconnectSessions: (sessionIds) => {
    if (sessionIds.length === 0) return;
    namespace.in(sessionIds.map(sessionRoom)).disconnectSockets(true);
  },
  detachMember: (userId, orgId) => {
    const sockets = namespace.in(userRoom(userId));
    sockets.emit(MEMBER_REMOVED_EVENT, { orgId });
    sockets.socketsLeave(organizationRoom(orgId));
  },
  closeOrganization: (orgId) => {
    const room = organizationRoom(orgId);
    namespace.in(room).socketsLeave(room);
  },
  disconnectVisitors: () => undefined,
});
