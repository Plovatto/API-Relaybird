import type { Logger } from 'pino';
import type { VisitorSocketDeps } from '../../src/sockets/index.js';
import { sharedDb } from '../fixtures/app.js';
import { startSocketServerOn } from './socket-harness.js';

export type { SocketTestServer } from './socket-harness.js';

export const startSocketServer = (
  clock: () => Date = () => new Date(),
  visitorOverrides: Partial<VisitorSocketDeps> = {},
  logger?: Logger,
) => startSocketServerOn(sharedDb(), clock, {}, visitorOverrides, logger);
