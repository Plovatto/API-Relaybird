import type { SocketAck } from './contracts.js';

export type NoEvents = Record<string, never>;

export type ServerEvents = Record<string, (...args: unknown[]) => void>;

export const handshakeError = (code: string): Error =>
  Object.assign(new Error(code), { data: { code } });

export const asAck = <T = SocketAck>(candidate: unknown): ((ack: T) => void) =>
  typeof candidate === 'function' ? (candidate as (ack: T) => void) : () => undefined;
