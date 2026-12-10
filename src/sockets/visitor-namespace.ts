import type { Logger } from 'pino';
import type { Namespace, Socket } from 'socket.io';
import type { Env } from '../config/env.js';
import { SOCKET_EVENT_RATE_LIMIT, type RateLimitConfig } from '../config/limits.js';
import { VISITOR_SOCKET } from '../config/widget.js';
import { AppError } from '../lib/app-error.js';
import type { Clock } from '../lib/clock.js';
import type { ResolveVisitor, VisitorContext } from '../modules/widget/index.js';
import { visitorRoom } from './contracts.js';
import { clientAddress } from './client-address.js';
import { createConnectionLimiter, holdConnectionSlot } from './connection-limiter.js';
import {
  createEventLimiter,
  createKeyedEventLimiter,
  type KeyedEventLimiter,
} from './event-limiter.js';
import { asAck, handshakeError, type NoEvents, type ServerEvents } from './socket-types.js';
import {
  VISITOR_EVENTS,
  VisitorHandshakeAuthSchema,
  VisitorMessageSendAckSchema,
  VisitorMessageSendPayloadSchema,
  VisitorTypingClientPayloadSchema,
  visitorServerPayloadSchema,
  type VisitorMessageSendAck,
  type VisitorMessageSendPayload,
} from './visitor-contracts.js';

export interface VisitorClientEvents {
  'message:send': (payload: unknown, ack?: unknown) => void;
  typing: (payload: unknown) => void;
}

export interface VisitorSocketData {
  visitor: VisitorContext;
  address: string;
  handshakeSequence: number;
}

export type VisitorNamespace = Namespace<
  VisitorClientEvents,
  ServerEvents,
  NoEvents,
  VisitorSocketData
>;

type VisitorSocket = Socket<VisitorClientEvents, ServerEvents, NoEvents, VisitorSocketData>;

export interface VisitorMessageInput {
  visitor: VisitorContext;
  address: string;
  message: VisitorMessageSendPayload;
}

export type VisitorMessageHandler = (input: VisitorMessageInput) => Promise<VisitorMessageSendAck>;

export interface VisitorTypingInput {
  visitor: VisitorContext;
  isTyping: boolean;
}

export type VisitorTypingHandler = (input: VisitorTypingInput) => void;

export type PageOriginRecorder = (visitor: VisitorContext, pageOrigin: string) => Promise<void>;

export const rejectVisitorMessage: VisitorMessageHandler = () =>
  Promise.resolve({ ok: false, code: 'NOT_FOUND' });

export interface VisitorSocketDeps {
  resolveVisitor: ResolveVisitor;
  recordPageOrigin?: PageOriginRecorder;
  handleMessage?: VisitorMessageHandler;
  handleTyping?: VisitorTypingHandler;
  messageLimiter?: KeyedEventLimiter;
  handshakeRateLimit?: RateLimitConfig;
}

export interface VisitorHub {
  publishToVisitor(visitorId: string, event: string, payload: unknown): void;
  disconnectVisitors(orgId: string): void;
}

interface VisitorNamespaceContext extends VisitorSocketDeps {
  env: Pick<Env, 'WEB_ORIGIN' | 'TRUST_PROXY_HOPS'>;
  logger: Logger;
  clock: Clock;
}

const HANDSHAKE_REFUSALS: ReadonlySet<string> = new Set([
  'VISITOR_SESSION_INVALID',
  'WIDGET_DISABLED',
]);

const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : 'UnknownError';

export const registerVisitorNamespace = (
  namespace: VisitorNamespace,
  {
    env,
    logger,
    clock,
    resolveVisitor,
    recordPageOrigin,
    handleMessage = rejectVisitorMessage,
    handleTyping = () => undefined,
    messageLimiter = createKeyedEventLimiter(VISITOR_SOCKET.messageRateLimit, clock),
    handshakeRateLimit = VISITOR_SOCKET.handshakeRateLimit,
  }: VisitorNamespaceContext,
): VisitorHub => {
  const connections = createConnectionLimiter(VISITOR_SOCKET.maxConnectionsPerVisitor);
  const handshakes = createKeyedEventLimiter(handshakeRateLimit, clock);
  const revokedAt = new Map<string, number>();
  let revocations = 0;

  const admit = async (socket: VisitorSocket): Promise<string | null> => {
    socket.data.handshakeSequence = revocations;
    if (socket.handshake.headers.origin !== env.WEB_ORIGIN) return 'ORIGIN_NOT_ALLOWED';
    socket.data.address = clientAddress(socket.handshake, env.TRUST_PROXY_HOPS);
    if (!handshakes.allow(socket.data.address)) return 'RATE_LIMITED';
    const auth = VisitorHandshakeAuthSchema.safeParse(socket.handshake.auth);
    if (!auth.success) return 'VISITOR_SESSION_INVALID';
    const visitor = await resolveVisitor({
      token: auth.data.token,
      publicKey: auth.data.publicKey,
      now: clock(),
    });
    const room = visitorRoom(visitor.visitorId);
    const foreignRoom = [...socket.rooms].some((name) => name !== socket.id && name !== room);
    if (socket.recovered && foreignRoom) return 'VISITOR_SESSION_INVALID';
    if (holdConnectionSlot(connections, visitor.visitorId, socket) !== 'held')
      return 'RATE_LIMITED';
    socket.data.visitor = visitor;
    if (auth.data.pageOrigin !== undefined && recordPageOrigin) {
      await recordPageOrigin(visitor, auth.data.pageOrigin).catch((error: unknown) => {
        logger.error({ errorName: errorName(error) }, 'visitor page origin update failed');
      });
    }
    return null;
  };

  namespace.use((socket, next) => {
    admit(socket).then(
      (refusal) => {
        if (refusal === null) next();
        else next(handshakeError(refusal));
      },
      (error: unknown) => {
        const code = error instanceof AppError ? error.code : undefined;
        if (code !== undefined && HANDSHAKE_REFUSALS.has(code)) {
          next(handshakeError(code));
          return;
        }
        logger.error({ errorName: errorName(error) }, 'visitor handshake failed');
        next(handshakeError('INTERNAL_ERROR'));
      },
    );
  });

  const sendMessage = (
    visitor: VisitorContext,
    address: string,
    payload: unknown,
    ack: unknown,
  ): void => {
    const reply = asAck(ack);
    const message = VisitorMessageSendPayloadSchema.safeParse(payload);
    if (!message.success) {
      reply({ ok: false, code: 'VALIDATION_FAILED' });
      return;
    }
    handleMessage({ visitor, address, message: message.data })
      .then((result) => {
        const checked = VisitorMessageSendAckSchema.safeParse(result);
        if (checked.success) {
          reply(checked.data);
          return;
        }
        logger.error('visitor message handler returned an invalid ack');
        reply({ ok: false, code: 'INTERNAL_ERROR' });
      })
      .catch((error: unknown) => {
        logger.error({ errorName: errorName(error) }, 'visitor message handler failed');
        reply({ ok: false, code: 'INTERNAL_ERROR' });
      });
  };

  namespace.on('connection', (socket) => {
    const { visitor, address, handshakeSequence } = socket.data;
    if ((revokedAt.get(visitor.organizationId) ?? 0) > handshakeSequence) {
      socket.disconnect(true);
      return;
    }
    const allowTyping = createEventLimiter(
      { windowMs: VISITOR_SOCKET.typingIntervalMs, limit: 1 },
      clock,
    );
    const allowUnknown = createEventLimiter(SOCKET_EVENT_RATE_LIMIT, clock);
    void socket.join(visitorRoom(visitor.visitorId));
    socket.use(([event, ...args], next) => {
      if (event === VISITOR_EVENTS.messageSend) {
        if (messageLimiter.allow(visitor.visitorId)) {
          next();
          return;
        }
        asAck(args[args.length - 1])({
          ok: false,
          code: 'RATE_LIMITED',
          retryAfterSeconds: messageLimiter.retryAfterSeconds(visitor.visitorId),
        });
        return;
      }
      if (event === VISITOR_EVENTS.typing) {
        if (allowTyping()) next();
        return;
      }
      if (!allowUnknown()) socket.disconnect(true);
    });
    socket.on(VISITOR_EVENTS.messageSend, (payload, ack) => {
      sendMessage(visitor, address, payload, ack);
    });
    socket.on(VISITOR_EVENTS.typing, (payload) => {
      const typing = VisitorTypingClientPayloadSchema.safeParse(payload);
      if (typing.success) handleTyping({ visitor, isTyping: typing.data.isTyping });
    });
  });

  return {
    publishToVisitor: (visitorId, event, payload) => {
      const schema = visitorServerPayloadSchema(event);
      if (!schema) {
        logger.error({ event }, 'visitor event refused: unknown event');
        return;
      }
      const parsed = schema.safeParse(payload);
      if (!parsed.success) {
        const issues = parsed.error.issues.map(({ code, path }) => ({
          code,
          path: path.map(String).join('.'),
        }));
        logger.error({ event, issues }, 'visitor event refused: invalid payload');
        return;
      }
      namespace.to(visitorRoom(visitorId)).emit(event, parsed.data);
    },
    disconnectVisitors: (orgId) => {
      revocations += 1;
      revokedAt.set(orgId, revocations);
      for (const socket of namespace.sockets.values()) {
        if (socket.data.visitor.organizationId === orgId) socket.disconnect(true);
      }
    },
  };
};
