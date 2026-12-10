import { STAFF_NAMESPACE, staffEventContracts, type SocketEventContracts } from './contracts.js';

export const socketEventContracts: Readonly<Record<string, SocketEventContracts>> = {
  [STAFF_NAMESPACE]: staffEventContracts,
};
