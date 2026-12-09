import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io, type ManagerOptions, type Socket, type SocketOptions } from 'socket.io-client';
import { parseEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { createSessionService } from '../../src/modules/auth/session.service.js';
import { createOrganizationsService } from '../../src/modules/organizations/organizations.service.js';
import { createLateBoundRealtimeHub, createRealtimeServer } from '../../src/sockets/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../fixtures/app.js';
import { validEnvSource } from '../fixtures/env.js';

export interface SocketTestServer {
  app: ReturnType<typeof buildTestApp>;
  hub: ReturnType<typeof createLateBoundRealtimeHub>;
  url: string;
  connect(cookie: string | undefined, options?: ClientOptions): Socket;
  settle(client: Socket): Promise<string>;
  close(): Promise<void>;
}

export interface ClientOptions {
  origin?: string | null;
  reconnection?: boolean;
}

const handshakeCode = (error: Error): string => {
  const { data } = error as Error & { data?: { code?: unknown } };
  return typeof data?.code === 'string' ? data.code : error.message;
};

export const listenOnRandomPort = (server: HttpServer): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });

export const startSocketServer = async (
  clock: () => Date = () => new Date(),
): Promise<SocketTestServer> => {
  const hub = createLateBoundRealtimeHub();
  const app = buildTestApp({ clock, realtime: hub });
  const httpServer = createServer(app);
  const realtime = createRealtimeServer(httpServer, {
    env: parseEnv(validEnvSource()),
    logger: createLogger({ level: 'silent' }),
    sessions: createSessionService({ db: sharedDb(), clock }),
    resolveMembership: createOrganizationsService({ db: sharedDb() }).resolveMembership,
    clock,
  });
  hub.bind(realtime.hub);
  const port = await listenOnRandomPort(httpServer);
  const url = `http://127.0.0.1:${String(port)}/staff`;
  const clients: Socket[] = [];

  const connect = (cookie: string | undefined, options: ClientOptions = {}): Socket => {
    const origin = options.origin === undefined ? webOrigin : options.origin;
    const extraHeaders: Record<string, string> = {};
    if (cookie) extraHeaders['cookie'] = cookie;
    if (origin !== null) extraHeaders['origin'] = origin;
    const settings: Partial<ManagerOptions & SocketOptions> = {
      transports: ['websocket'],
      extraHeaders,
      forceNew: true,
      reconnection: options.reconnection ?? false,
      reconnectionDelay: 20,
      reconnectionDelayMax: 50,
    };
    const client = io(url, settings);
    clients.push(client);
    return client;
  };

  const settle = (client: Socket) =>
    new Promise<string>((resolve) => {
      client.once('connect', () => {
        resolve('connected');
      });
      client.once('connect_error', (error) => {
        resolve(handshakeCode(error));
      });
    });

  const close = async (): Promise<void> => {
    for (const client of clients) client.close();
    await realtime.close();
  };

  return { app, hub, url, connect, settle, close };
};
