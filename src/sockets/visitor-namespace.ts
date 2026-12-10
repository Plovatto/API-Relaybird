import type { Logger } from 'pino';
import type { Namespace, Socket } from 'socket.io';
import { VISITOR_SOCKET } from '../config/widget.js';
import type { Env } from '../config/env.js';
import { AppError } from '../lib/app-error.js';
import type { Clock } from '../lib/clock.js';
import type { ResolveVisitor, VisitorContext } from '../modules/widget/index.js';
import { visitorRoom } from './contracts.js';
import { createConnectionLimiter } from './connection-limiter.js';
import { createEventLimiter } from './event-limiter.js';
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
}

export interface VisitorHub {
  publishToVisitor(visitorId: string, event: string, payload: unknown): void;
  disconnectVisitors(orgId: string): void;
}

interface VisitorNamespaceContext extends VisitorSocketDeps {
  env: Pick<Env, 'WEB_ORIGIN'>;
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
  }: VisitorNamespaceContext,
): VisitorHub => {
  const connections = createConnectionLimiter(VISITOR_SOCKET.maxConnectionsPerVisitor);

  const admit = async (socket: VisitorSocket): Promise<string | null> => {
    if (socket.handshake.headers.origin !== env.WEB_ORIGIN) return 'ORIGIN_NOT_ALLOWED';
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
    const release = connections.acquire(visitor.visitorId);
    if (!release) return 'RATE_LIMITED';
    socket.on('disconnect', () => {
      if (!socket.connected) release();
    });
    socket.conn.once('close', release);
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

  const sendMessage = (visitor: VisitorContext, payload: unknown, ack: unknown): void => {
    const reply = asAck<VisitorMessageSendAck>(ack);
    const message = VisitorMessageSendPayloadSchema.safeParse(payload);
    if (!message.success) {
      reply({ ok: false, code: 'VALIDATION_FAILED' });
      return;
    }
    handleMessage({ visitor, message: message.data })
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
    const { visitor } = socket.data;
    const allowMessage = createEventLimiter(VISITOR_SOCKET.messageRateLimit, clock);
    const allowTyping = createEventLimiter(
      { windowMs: VISITOR_SOCKET.typingIntervalMs, limit: 1 },
      clock,
    );
    void socket.join(visitorRoom(visitor.visitorId));
    socket.use(([event, ...args], next) => {
      if (event === VISITOR_EVENTS.messageSend && !allowMessage()) {
        asAck<VisitorMessageSendAck>(args[args.length - 1])({ ok: false, code: 'RATE_LIMITED' });
        return;
      }
      if (event === VISITOR_EVENTS.typing && !allowTyping()) return;
      next();
    });
    socket.on(VISITOR_EVENTS.messageSend, (payload, ack) => {
      sendMessage(visitor, payload, ack);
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
      for (const socket of namespace.sockets.values()) {
        if (socket.data.visitor.organizationId === orgId) socket.disconnect(true);
      }
    },
  };
};
