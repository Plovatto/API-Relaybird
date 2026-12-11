import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';
import {
  SOCKET_EVENT_RATE_LIMIT,
  SOCKET_MAX_PAYLOAD_BYTES,
  SOCKET_PING_INTERVAL_MS,
  SOCKET_PING_TIMEOUT_MS,
  SOCKET_RECOVERY_WINDOW_MS,
} from '../config/limits.js';
import { STAFF_SOCKET } from '../config/conversations.js';
import type { Role } from '../database/schema/index.js';
import { actorKey } from '../lib/actor-key.js';
import { systemClock, type Clock } from '../lib/clock.js';
import { readSessionTokenFromHeader } from '../lib/session-cookie.js';
import type { MembershipLookup } from '../middleware/org-access.js';
import type { AuthContext } from '../modules/auth/auth.model.js';
import type { SessionService } from '../modules/auth/session.service.js';
import {
  CONVERSATION_ROOM_PREFIX,
  ORG_JOIN_EVENT,
  ORGANIZATION_ROOM_PREFIX,
  OrgJoinPayloadSchema,
  STAFF_NAMESPACE,
  conversationRoom,
  organizationRoom,
  sessionRoom,
  userRoom,
} from './contracts.js';
import { holdConnectionSlot } from './connection-limiter.js';
import { createRecoveryGuard, createRecoveryGuardAdapter } from './recovery-guard.js';
import { createEventLimiter } from './event-limiter.js';
import { createStaffConnectionLimiter } from './staff-connection-limiter.js';
import { createNamespaceRealtimeHub, type RealtimeHub } from './realtime-hub.js';
import { asAck, handshakeError, type NoEvents, type ServerEvents } from './socket-types.js';
import {
  ConversationRefPayloadSchema,
  MessageSendPayloadSchema,
  PresenceSetPayloadSchema,
  STAFF_EVENTS,
  StaffAckSchema,
  StaffMessageSendAckSchema,
  TypingClientPayloadSchema,
  type StaffAck,
  type StaffAckErrorCode,
} from './staff-contracts.js';
import type {
  FindConversationOrganization,
  StaffSocketMember,
  StaffSocketPort,
} from './staff-port.js';
import { VISITOR_NAMESPACE } from './visitor-contracts.js';
import {
  registerVisitorNamespace,
  type VisitorNamespace,
  type VisitorSocketDeps,
} from './visitor-namespace.js';

interface StaffSocketDeps {
  port: StaffSocketPort;
  findConversationOrganization: FindConversationOrganization;
}

export interface RealtimeServerDeps {
  env: Pick<Env, 'WEB_ORIGIN' | 'TRUST_PROXY_HOPS'>;
  logger: Logger;
  sessions: Pick<SessionService, 'resolve'>;
  resolveMembership: MembershipLookup;
  visitors: VisitorSocketDeps;
  staff: StaffSocketDeps;
  clock?: Clock;
}

export interface RealtimeServer {
  hub: RealtimeHub;
  dropTransport(socketId: string): boolean;
  close(): Promise<void>;
}

interface StaffMembershipData {
  membershipId: string;
  organizationId: string;
  role: Role;
}

interface StaffSocketData {
  auth: AuthContext;
  membership?: StaffMembershipData;
}

interface StaffClientEvents {
  'org:join': (payload: unknown, ack?: unknown) => void;
  'conversation:open': (payload: unknown, ack?: unknown) => void;
  'conversation:leave': (payload: unknown, ack?: unknown) => void;
  'message:send': (payload: unknown, ack?: unknown) => void;
  typing: (payload: unknown) => void;
  'presence:set': (payload: unknown, ack?: unknown) => void;
}

type StaffServerEvents = ServerEvents;

type StaffServer = Server<StaffClientEvents, StaffServerEvents, NoEvents, StaffSocketData>;

export type StaffNamespace = ReturnType<StaffServer['of']>;

export type StaffSocket = Socket<StaffClientEvents, StaffServerEvents, NoEvents, StaffSocketData>;

type AckCallback = (ack: StaffAck) => void;

const fail = (code: StaffAckErrorCode): StaffAck => ({ ok: false, code });

const roomsWithPrefix = (socket: StaffSocket, prefix: string): string[] =>
  [...socket.rooms].filter((room) => room.startsWith(prefix));

const organizationRooms = (socket: StaffSocket): string[] =>
  roomsWithPrefix(socket, ORGANIZATION_ROOM_PREFIX);

const conversationRooms = (socket: StaffSocket): string[] =>
  roomsWithPrefix(socket, CONVERSATION_ROOM_PREFIX);

const memberOf = (socket: StaffSocket): StaffSocketMember | undefined => {
  const { membership, auth } = socket.data;
  return membership ? { socketId: socket.id, ...auth, ...membership } : undefined;
};

export const createRealtimeServer = (
  httpServer: HttpServer,
  {
    env,
    logger,
    sessions,
    resolveMembership,
    visitors,
    staff: { port, findConversationOrganization },
    clock = systemClock,
  }: RealtimeServerDeps,
): RealtimeServer => {
  const recoveryGuard = createRecoveryGuard(clock);
  const io: StaffServer = new Server(httpServer, {
    adapter: createRecoveryGuardAdapter(recoveryGuard),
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
  const connectionsByUser = createStaffConnectionLimiter();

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
        if (holdConnectionSlot(connectionsByUser, auth, socket) !== 'held') {
          next(handshakeError('RATE_LIMITED'));
          return;
        }
        socket.data.auth = auth;
        next();
      },
      (error: unknown) => {
        logger.error({ err: error }, 'socket session lookup failed');
        next(handshakeError('INTERNAL_ERROR'));
      },
    );
  });

  const leaveConversationRooms = (socket: StaffSocket): void => {
    for (const room of conversationRooms(socket)) void socket.leave(room);
  };

  const endMembership = (socket: StaffSocket): void => {
    const member = memberOf(socket);
    if (!member) return;
    delete socket.data.membership;
    leaveConversationRooms(socket);
    port.onSocketClosed(member);
  };

  const joinOrganization = async (socket: StaffSocket, payload: unknown, ack: AckCallback) => {
    const parsed = OrgJoinPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      ack(fail('VALIDATION_FAILED'));
      return;
    }
    const mark = recoveryGuard.mark();
    const membership = await resolveMembership(parsed.data.orgId, socket.data.auth.userId);
    if (!membership) {
      ack(fail('NOT_FOUND'));
      return;
    }
    const target = organizationRoom(parsed.data.orgId);
    const switched = socket.data.membership?.organizationId !== parsed.data.orgId;
    if (switched) endMembership(socket);
    for (const room of organizationRooms(socket)) {
      if (room !== target) await socket.leave(room);
    }
    if (revokedSince(socket, mark, parsed.data.orgId)) {
      ack(fail('NOT_FOUND'));
      return;
    }
    const joining = socket.join(target);
    socket.data.membership = {
      membershipId: membership.membershipId,
      organizationId: parsed.data.orgId,
      role: membership.role,
    };
    await joining;
    const member = memberOf(socket);
    if (switched && member) port.onMembershipJoined(member);
    ack({ ok: true });
  };

  const openConversation = async (socket: StaffSocket, payload: unknown, ack: AckCallback) => {
    const parsed = ConversationRefPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      ack(fail('VALIDATION_FAILED'));
      return;
    }
    const organizationId = socket.data.membership?.organizationId;
    if (organizationId === undefined) {
      ack(fail('NOT_FOUND'));
      return;
    }
    const room = conversationRoom(parsed.data.conversationId);
    if (socket.rooms.has(room)) {
      ack({ ok: true });
      return;
    }
    const found = await findConversationOrganization(organizationId, parsed.data.conversationId);
    if (found === undefined || socket.data.membership?.organizationId !== organizationId) {
      ack(fail('NOT_FOUND'));
      return;
    }
    if (conversationRooms(socket).length >= STAFF_SOCKET.maxRoomsPerSocket) {
      ack(fail('RATE_LIMITED'));
      return;
    }
    await socket.join(room);
    ack({ ok: true });
  };

  const leaveConversation = async (socket: StaffSocket, payload: unknown, ack: AckCallback) => {
    const parsed = ConversationRefPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      ack(fail('VALIDATION_FAILED'));
      return;
    }
    await socket.leave(conversationRoom(parsed.data.conversationId));
    ack({ ok: true });
  };

  const sendMessage = async (socket: StaffSocket, payload: unknown, ack: unknown) => {
    const reply = asAck(ack);
    const message = MessageSendPayloadSchema.safeParse(payload);
    if (!message.success) {
      reply(fail('VALIDATION_FAILED'));
      return;
    }
    const member = memberOf(socket);
    if (!member) {
      reply(fail('NOT_FOUND'));
      return;
    }
    const result = StaffMessageSendAckSchema.safeParse(
      await port.handleMessage({ member, message: message.data }),
    );
    if (result.success) {
      reply(result.data);
      return;
    }
    logger.error('staff message handler returned an invalid ack');
    reply(fail('INTERNAL_ERROR'));
  };

  const setPresence = async (socket: StaffSocket, payload: unknown, ack: AckCallback) => {
    const parsed = PresenceSetPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      ack(fail('VALIDATION_FAILED'));
      return;
    }
    const member = memberOf(socket);
    if (!member) {
      ack(fail('NOT_FOUND'));
      return;
    }
    const result = StaffAckSchema.safeParse(
      await port.handlePresence({ member, status: parsed.data.status }),
    );
    if (result.success) {
      ack(result.data);
      return;
    }
    logger.error('staff presence handler returned an invalid ack');
    ack(fail('INTERNAL_ERROR'));
  };

  const forwardTyping = (socket: StaffSocket, payload: unknown): void => {
    const typing = TypingClientPayloadSchema.safeParse(payload);
    const member = memberOf(socket);
    if (!typing.success || !member) return;
    if (!socket.rooms.has(conversationRoom(typing.data.conversationId))) return;
    port.handleTyping({ member, ...typing.data });
  };

  const revokedSince = (socket: StaffSocket, mark: number, organizationId: string): boolean =>
    recoveryGuard.revokedSince(mark, {
      userId: socket.data.auth.userId,
      sessionId: socket.data.auth.sessionId,
      organizationId,
    });

  const revalidateRecoveredRooms = async (socket: StaffSocket): Promise<void> => {
    const mark = recoveryGuard.mark();
    let organizationId: string | undefined;
    for (const room of organizationRooms(socket)) {
      const candidate = room.slice(ORGANIZATION_ROOM_PREFIX.length);
      const membership = await resolveMembership(candidate, socket.data.auth.userId);
      if (!membership || revokedSince(socket, mark, candidate) || !socket.rooms.has(room)) {
        await socket.leave(room);
        continue;
      }
      organizationId = candidate;
      socket.data.membership = {
        membershipId: membership.membershipId,
        organizationId: candidate,
        role: membership.role,
      };
    }
    if (organizationId === undefined) delete socket.data.membership;
    for (const room of conversationRooms(socket)) {
      const found =
        organizationId === undefined
          ? undefined
          : await findConversationOrganization(
              organizationId,
              room.slice(CONVERSATION_ROOM_PREFIX.length),
            );
      if (found === undefined) await socket.leave(room);
    }
    const member = memberOf(socket);
    if (member) port.onMembershipJoined(member);
  };

  const reportFailure = (event: string, reply: (ack: StaffAck) => void) => (error: unknown) => {
    logger.error({ err: error }, `socket ${event} failed`);
    reply(fail('INTERNAL_ERROR'));
  };

  staff.on('connection', (socket) => {
    const allow = createEventLimiter(SOCKET_EVENT_RATE_LIMIT, clock);
    const allowTyping = createEventLimiter(
      { windowMs: STAFF_SOCKET.typingIntervalMs, limit: 1 },
      clock,
    );
    const sender = actorKey(socket.data.auth);
    socket.use(([event, ...args], next) => {
      const reply = asAck(args[args.length - 1]);
      if (event === STAFF_EVENTS.typing) {
        if (allowTyping()) next();
        return;
      }
      if (event === STAFF_EVENTS.messageSend) {
        if (port.messageLimiter.allow(sender)) next();
        else reply(fail('RATE_LIMITED'));
        return;
      }
      if (allow()) next();
      else reply(fail('RATE_LIMITED'));
    });
    void socket.join([userRoom(socket.data.auth.userId), sessionRoom(socket.data.auth.sessionId)]);
    if (socket.recovered) {
      delete socket.data.membership;
      revalidateRecoveredRooms(socket).catch((error: unknown) => {
        logger.error({ err: error }, 'socket room revalidation failed');
        socket.disconnect(true);
      });
    }
    socket.on(ORG_JOIN_EVENT, (payload, ack) => {
      const reply = asAck(ack);
      joinOrganization(socket, payload, reply).catch(reportFailure(ORG_JOIN_EVENT, reply));
    });
    socket.on(STAFF_EVENTS.conversationOpen, (payload, ack) => {
      const reply = asAck(ack);
      openConversation(socket, payload, reply).catch(
        reportFailure(STAFF_EVENTS.conversationOpen, reply),
      );
    });
    socket.on(STAFF_EVENTS.conversationLeave, (payload, ack) => {
      const reply = asAck(ack);
      leaveConversation(socket, payload, reply).catch(
        reportFailure(STAFF_EVENTS.conversationLeave, reply),
      );
    });
    socket.on(STAFF_EVENTS.messageSend, (payload, ack) => {
      sendMessage(socket, payload, ack).catch(reportFailure(STAFF_EVENTS.messageSend, asAck(ack)));
    });
    socket.on(STAFF_EVENTS.presenceSet, (payload, ack) => {
      const reply = asAck(ack);
      setPresence(socket, payload, reply).catch(reportFailure(STAFF_EVENTS.presenceSet, reply));
    });
    socket.on(STAFF_EVENTS.typing, (payload) => {
      forwardTyping(socket, payload);
    });
    socket.on('disconnect', () => {
      const member = memberOf(socket);
      if (member) port.onSocketClosed(member);
    });
  });

  return {
    hub: createNamespaceRealtimeHub(staff, visitorHub, { logger, endMembership, recoveryGuard }),
    dropTransport: (socketId) => {
      const socket = staff.sockets.get(socketId);
      if (!socket) return false;
      socket.conn.close();
      return true;
    },
    close: () => io.close(),
  };
};
