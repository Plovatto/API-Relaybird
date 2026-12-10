import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import {
  SOCKET_EVENT_RATE_LIMIT,
  SOCKET_MAX_CONNECTIONS_PER_USER,
  SOCKET_MAX_PAYLOAD_BYTES,
  SOCKET_PING_INTERVAL_MS,
  SOCKET_PING_TIMEOUT_MS,
  SOCKET_RECOVERY_WINDOW_MS,
} from '../config/limits.js';
import { systemClock, type Clock } from '../lib/clock.js';
import { readSessionTokenFromHeader } from '../lib/session-cookie.js';
import type { MembershipLookup } from '../middleware/org-access.js';
import type { AuthContext } from '../modules/auth/auth.model.js';
import type { SessionService } from '../modules/auth/session.service.js';
import {
  ORG_JOIN_EVENT,
  ORGANIZATION_ROOM_PREFIX,
  OrgJoinPayloadSchema,
  STAFF_NAMESPACE,
  organizationRoom,
  sessionRoom,
  userRoom,
  type SocketAck,
  type SocketAckErrorCode,
} from './contracts.js';
import { createEventLimiter } from './event-limiter.js';
import { createNamespaceRealtimeHub, type RealtimeHub } from './realtime-hub.js';
import { asAck, handshakeError, type NoEvents, type ServerEvents } from './socket-types.js';
import { VISITOR_NAMESPACE } from './visitor-contracts.js';
import {
  registerVisitorNamespace,
  type VisitorNamespace,
  type VisitorSocketDeps,
} from './visitor-namespace.js';

export interface RealtimeServerDeps {
  env: Pick<Env, 'WEB_ORIGIN'>;
  logger: Logger;
  sessions: Pick<SessionService, 'resolve'>;
  resolveMembership: MembershipLookup;
  visitors: VisitorSocketDeps;
  clock?: Clock;
}

export interface RealtimeServer {
  hub: RealtimeHub;
  close(): Promise<void>;
}

interface StaffSocketData {
  auth: AuthContext;
}

export interface StaffClientEvents {
  'org:join': (payload: unknown, ack?: unknown) => void;
}

export type StaffServerEvents = ServerEvents;

export type StaffServer = Server<StaffClientEvents, StaffServerEvents, NoEvents, StaffSocketData>;

export type StaffNamespace = ReturnType<StaffServer['of']>;

type StaffSocket = Socket<StaffClientEvents, StaffServerEvents, NoEvents, StaffSocketData>;

type AckCallback = (ack: SocketAck) => void;

const fail = (code: SocketAckErrorCode): SocketAck => ({ ok: false, code });

const organizationRooms = (socket: StaffSocket): string[] =>
  [...socket.rooms].filter((room) => room.startsWith(ORGANIZATION_ROOM_PREFIX));

export const createRealtimeServer = (
  httpServer: HttpServer,
  { env, logger, sessions, resolveMembership, visitors, clock = systemClock }: RealtimeServerDeps,
): RealtimeServer => {
  const io: StaffServer = new Server(httpServer, {
    cors: { origin: env.WEB_ORIGIN, credentials: true },
    pingInterval: SOCKET_PING_INTERVAL_MS,
    pingTimeout: SOCKET_PING_TIMEOUT_MS,
    maxHttpBufferSize: SOCKET_MAX_PAYLOAD_BYTES,
    connectionStateRecovery: {
      maxDisconnectionDuration: SOCKET_RECOVERY_WINDOW_MS,
      skipMiddlewares: false,
    },
  });
  const staff = io.of(STAFF_NAMESPACE);
  const visitorNamespace = io.of(VISITOR_NAMESPACE) as unknown as VisitorNamespace;
  const visitorHub = registerVisitorNamespace(visitorNamespace, {
    ...visitors,
    env,
    logger,
    clock,
  });
  const connectionsByUser = new Map<string, number>();

  staff.use((socket, next) => {
    const { origin, cookie } = socket.handshake.headers;
    if (origin !== env.WEB_ORIGIN) {
      next(handshakeError('ORIGIN_NOT_ALLOWED'));
      return;
    }
    const token = readSessionTokenFromHeader(cookie);
    if (!token) {
      next(handshakeError('UNAUTHENTICATED'));
      return;
    }
    sessions.resolve(token).then(
      (auth) => {
        if (!auth) {
          next(handshakeError('UNAUTHENTICATED'));
          return;
        }
        const open = connectionsByUser.get(auth.userId) ?? 0;
        if (open >= SOCKET_MAX_CONNECTIONS_PER_USER) {
          next(handshakeError('RATE_LIMITED'));
          return;
        }
        connectionsByUser.set(auth.userId, open + 1);
        socket.once('disconnect', () => {
          const remaining = (connectionsByUser.get(auth.userId) ?? 1) - 1;
          if (remaining > 0) connectionsByUser.set(auth.userId, remaining);
          else connectionsByUser.delete(auth.userId);
        });
        socket.data.auth = auth;
        next();
      },
      (error: unknown) => {
        logger.error({ err: error }, 'socket session lookup failed');
        next(handshakeError('INTERNAL_ERROR'));
      },
    );
  });

  const joinOrganization = async (socket: StaffSocket, payload: unknown, ack: AckCallback) => {
    const parsed = OrgJoinPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      ack(fail('VALIDATION_FAILED'));
      return;
    }
    const membership = await resolveMembership(parsed.data.orgId, socket.data.auth.userId);
    if (!membership) {
      ack(fail('NOT_FOUND'));
      return;
    }
    const target = organizationRoom(parsed.data.orgId);
    for (const room of organizationRooms(socket)) {
      if (room !== target) await socket.leave(room);
    }
    await socket.join(target);
    ack({ ok: true });
  };

  const revalidateRecoveredRooms = async (socket: StaffSocket): Promise<void> => {
    for (const room of organizationRooms(socket)) {
      const membership = await resolveMembership(
        room.slice(ORGANIZATION_ROOM_PREFIX.length),
        socket.data.auth.userId,
      );
      if (!membership) await socket.leave(room);
    }
  };

  staff.on('connection', (socket) => {
    const allow = createEventLimiter(SOCKET_EVENT_RATE_LIMIT, clock);
    socket.use(([, ...args], next) => {
      if (allow()) {
        next();
        return;
      }
      asAck(args[args.length - 1])(fail('RATE_LIMITED'));
    });
    void socket.join([userRoom(socket.data.auth.userId), sessionRoom(socket.data.auth.sessionId)]);
    if (socket.recovered) {
      revalidateRecoveredRooms(socket).catch((error: unknown) => {
        logger.error({ err: error }, 'socket room revalidation failed');
        socket.disconnect(true);
      });
    }
    socket.on(ORG_JOIN_EVENT, (payload, ack) => {
      const reply = asAck(ack);
      joinOrganization(socket, payload, reply).catch((error: unknown) => {
        logger.error({ err: error }, 'socket org:join failed');
        reply(fail('INTERNAL_ERROR'));
      });
    });
  });

  return {
    hub: createNamespaceRealtimeHub(staff, visitorHub),
    close: () => io.close(),
  };
};
