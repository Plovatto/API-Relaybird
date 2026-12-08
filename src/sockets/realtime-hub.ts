import type { Namespace } from 'socket.io';
import { organizationRoom } from './contracts.js';

export interface RealtimeHub {
  publishToOrganization(orgId: string, event: string, payload: unknown): void;
}

export const noopRealtimeHub: RealtimeHub = {
  publishToOrganization: () => undefined,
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
    bind: (next) => {
      target = next;
    },
  };
};

export const createNamespaceRealtimeHub = (namespace: Namespace): RealtimeHub => ({
  publishToOrganization: (orgId, event, payload) => {
    namespace.to(organizationRoom(orgId)).emit(event, payload);
  },
});
