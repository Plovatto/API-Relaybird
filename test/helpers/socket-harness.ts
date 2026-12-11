import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import type { Logger } from 'pino';
import { io, type ManagerOptions, type Socket, type SocketOptions } from 'socket.io-client';
import type { AppDeps } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import type { Database } from '../../src/database/client.js';
import { createStaffConversationAccess } from '../../src/modules/conversations/index.js';
import type { MembershipLookup } from '../../src/middleware/org-access.js';
import { createSessionService } from '../../src/modules/auth/session.service.js';
import { createOrganizationsService } from '../../src/modules/organizations/organizations.service.js';
import { createVisitorSocketAccess } from '../../src/modules/widget/index.js';
import {
  createLateBoundRealtimeHub,
  createRealtimeServer,
  createStaffSocketPort,
  type VisitorSocketDeps,
} from '../../src/sockets/index.js';
import { validEnvSource } from '../fixtures/env.js';
import { buildAppOn, webOrigin } from './build-app.js';

export interface SocketTestServer {
  app: Express;
  hub: ReturnType<typeof createLateBoundRealtimeHub>;
  staffPort: ReturnType<typeof createStaffSocketPort>;
  url: string;
  visitorUrl: string;
  connect(cookie: string | undefined, options?: ClientOptions): Socket;
  connectVisitor(auth: Record<string, unknown> | undefined, options?: ClientOptions): Socket;
  settle(client: Socket): Promise<string>;
  resume(client: Socket): Promise<string>;
  dropFromServer(client: Socket): Promise<void>;
  close(): Promise<void>;
}

interface ClientOptions {
  origin?: string | null;
  reconnection?: boolean;
}

interface ClientCredentials {
  cookie?: string | undefined;
  auth?: Record<string, unknown> | undefined;
}

const handshakeCode = (error: Error): string => {
  const { data } = error as Error & { data?: { code?: unknown } };
  return typeof data?.code === 'string' ? data.code : error.message;
};

const listenOnRandomPort = (server: HttpServer): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });

export const startSocketServerOn = async (
  db: Database,
  clock: () => Date = () => new Date(),
  appOverrides: Partial<Omit<AppDeps, 'env' | 'clock' | 'realtime'>> = {},
  visitorOverrides: Partial<VisitorSocketDeps> = {},
  logger: Logger = createLogger({ level: 'silent' }),
  wrapMembership: (lookup: MembershipLookup) => MembershipLookup = (lookup) => lookup,
): Promise<SocketTestServer> => {
  const hub = createLateBoundRealtimeHub();
  const staffPort = createStaffSocketPort(clock);
  const app = buildAppOn(db, { ...appOverrides, clock, realtime: hub, staffSockets: staffPort });
  const httpServer = createServer(app);
  const realtime = createRealtimeServer(httpServer, {
    env: parseEnv(validEnvSource()),
    logger,
    sessions: createSessionService({ db, clock }),
    resolveMembership: wrapMembership(createOrganizationsService({ db }).resolveMembership),
    visitors: { ...createVisitorSocketAccess(db), ...visitorOverrides },
    staff: { port: staffPort, ...createStaffConversationAccess(db) },
    clock,
  });
  hub.bind(realtime.hub);
  const port = await listenOnRandomPort(httpServer);
  const baseUrl = `http://127.0.0.1:${String(port)}`;
  const url = `${baseUrl}/staff`;
  const visitorUrl = `${baseUrl}/visitor`;
  const clients: Socket[] = [];

  const open = (
    namespaceUrl: string,
    { cookie, auth }: ClientCredentials,
    options: ClientOptions,
  ): Socket => {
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
      ...(auth ? { auth } : {}),
    };
    const client = io(namespaceUrl, settings);
    clients.push(client);
    return client;
  };

  const connect = (cookie: string | undefined, options: ClientOptions = {}): Socket =>
    open(url, { cookie }, options);

  const connectVisitor = (
    auth: Record<string, unknown> | undefined,
    options: ClientOptions = {},
  ): Socket => open(visitorUrl, { auth }, options);

  const settle = (client: Socket) =>
    new Promise<string>((resolve) => {
      client.once('connect', () => {
        resolve('connected');
      });
      client.once('connect_error', (error) => {
        resolve(handshakeCode(error));
      });
    });

  const resume = (client: Socket) => {
    const outcome = settle(client);
    client.connect();
    return outcome;
  };

  const dropFromServer = async (client: Socket): Promise<void> => {
    const closed = new Promise<void>((resolve) => {
      client.once('disconnect', () => {
        resolve();
      });
    });
    if (client.id === undefined || !realtime.dropTransport(client.id)) {
      throw new Error('no server socket for the client');
    }
    await closed;
  };

  const close = async (): Promise<void> => {
    for (const client of clients) client.close();
    await realtime.close();
  };

  return {
    app,
    hub,
    staffPort,
    url,
    visitorUrl,
    connect,
    connectVisitor,
    settle,
    resume,
    dropFromServer,
    close,
  };
};

export const dropTransport = (client: Socket): Promise<void> =>
  new Promise((resolve) => {
    client.once('disconnect', () => {
      resolve();
    });
    client.io.engine.close();
  });

export const emitWithAck = (client: Socket, event: string, payload: unknown) =>
  new Promise<unknown>((resolve) => {
    client.emit(event, payload, resolve);
  });

export const collect = (client: Socket, event: string): unknown[] => {
  const received: unknown[] = [];
  client.on(event, (payload: unknown) => {
    received.push(payload);
  });
  return received;
};

export const joinOrganization = (client: Socket, orgId: string) =>
  emitWithAck(client, 'org:join', { orgId });

export const openConversation = (client: Socket, conversationId: string) =>
  emitWithAck(client, 'conversation:open', { conversationId });

export const reconnectAfterDrop = async (client: Socket): Promise<void> => {
  const reconnected = new Promise<void>((resolve) => {
    client.once('disconnect', () => {
      client.once('connect', () => {
        resolve();
      });
    });
  });
  client.io.engine.close();
  await reconnected;
};
