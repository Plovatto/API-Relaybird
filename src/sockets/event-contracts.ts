import { STAFF_NAMESPACE, staffEventContracts, type SocketEventContracts } from './contracts.js';
import { VISITOR_NAMESPACE, visitorEventContracts } from './visitor-contracts.js';

export const socketEventContracts: Readonly<Record<string, SocketEventContracts>> = {
  [STAFF_NAMESPACE]: staffEventContracts,
  [VISITOR_NAMESPACE]: visitorEventContracts,
};
