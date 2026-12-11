import type { SocketAck } from './contracts.js';
import type { StaffAck, StaffMessageSendAck } from './staff-contracts.js';
import type { VisitorMessageSendAck } from './visitor-contracts.js';

export type NoEvents = Record<string, never>;

export type ServerEvents = Record<string, (...args: unknown[]) => void>;

export const handshakeError = (code: string): Error =>
  Object.assign(new Error(code), { data: { code } });

export type AckCallback = (
  ack: SocketAck | VisitorMessageSendAck | StaffAck | StaffMessageSendAck,
) => void;

export const asAck = (candidate: unknown): AckCallback =>
  typeof candidate === 'function' ? (candidate as AckCallback) : () => undefined;
