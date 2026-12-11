import { v7 as uuidv7 } from 'uuid';
import {
  DEMO_MAX_ACTIVE_SESSIONS,
  DEMO_SESSION_ABSOLUTE_TTL_MS,
  DEMO_SESSION_IDLE_TTL_MS,
} from '../../config/demo.js';
import {
  MAX_ACTIVE_SESSIONS,
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
  SESSION_TOUCH_INTERVAL_MS,
  USER_AGENT_MAX_LENGTH,
} from '../../config/session.js';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { approximateIp } from '../../lib/ip.js';
import { messages } from '../../lib/messages.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import { generateSessionToken, hashToken } from '../../lib/tokens.js';
import type { AuthContext, ClientContext } from './auth.model.js';
import {
  findSessionByTokenHash,
  findUserIsDemo,
  insertSession,
  listActiveSessionsByRecency,
  revokeAllUserSessions,
  revokeOtherUserSessions,
  revokeSessions,
  revokeUserSession,
  touchSession,
} from './session.repository.js';

export interface SessionSummary {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  current: boolean;
}

export interface CreatedSession {
  token: string;
  evictedSessionIds: string[];
}

interface SessionPolicy {
  idleTtlMs: number;
  absoluteTtlMs: number;
  maxActive: number;
}

const REGULAR_POLICY: SessionPolicy = {
  idleTtlMs: SESSION_IDLE_TTL_MS,
  absoluteTtlMs: SESSION_ABSOLUTE_TTL_MS,
  maxActive: MAX_ACTIVE_SESSIONS,
};

const DEMO_POLICY: SessionPolicy = {
  idleTtlMs: DEMO_SESSION_IDLE_TTL_MS,
  absoluteTtlMs: DEMO_SESSION_ABSOLUTE_TTL_MS,
  maxActive: DEMO_MAX_ACTIVE_SESSIONS,
};

const sessionPolicyFor = (isDemo: boolean): SessionPolicy =>
  isDemo ? DEMO_POLICY : REGULAR_POLICY;

export interface SessionServiceDeps {
  db: Database;
  clock: Clock;
  realtime?: RealtimeHub;
}

export const createSessionService = ({
  db,
  clock,
  realtime = noopRealtimeHub,
}: SessionServiceDeps) => {
  const create = async (
    userId: string,
    client: ClientContext,
    executor: Database = db,
  ): Promise<CreatedSession> => {
    const now = clock();
    const policy = sessionPolicyFor(await findUserIsDemo(executor, userId));
    const active = await listActiveSessionsByRecency(executor, userId, now, policy.idleTtlMs);
    const excess = active.length - (policy.maxActive - 1);
    const evictedSessionIds = active.slice(0, Math.max(excess, 0)).map((session) => session.id);
    if (evictedSessionIds.length > 0) {
      await revokeSessions(executor, evictedSessionIds, now);
    }
    const token = generateSessionToken();
    await insertSession(executor, {
      id: uuidv7(),
      userId,
      tokenHash: hashToken(token),
      userAgent: client.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
      ip: approximateIp(client.ip),
      createdAt: now,
      lastUsedAt: now,
      expiresAt: new Date(now.getTime() + policy.absoluteTtlMs),
    });
    return { token, evictedSessionIds };
  };

  const resolve = async (token: string): Promise<AuthContext | undefined> => {
    const now = clock();
    const session = await findSessionByTokenHash(db, hashToken(token));
    if (!session || session.revokedAt !== null || session.userDeletedAt !== null) return undefined;
    const idleMs = now.getTime() - session.lastUsedAt.getTime();
    if (session.expiresAt <= now || idleMs >= sessionPolicyFor(session.isDemo).idleTtlMs) {
      return undefined;
    }
    if (idleMs >= SESSION_TOUCH_INTERVAL_MS) {
      await touchSession(db, session.id, now, new Date(now.getTime() - SESSION_TOUCH_INTERVAL_MS));
    }
    return { userId: session.userId, sessionId: session.id, isDemo: session.isDemo };
  };

  const listActive = async (
    userId: string,
    currentSessionId: string,
  ): Promise<SessionSummary[]> => {
    const active = await listActiveSessionsByRecency(db, userId, clock());
    return active
      .map((session) => ({
        id: session.id,
        userAgent: session.userAgent,
        ip: session.ip,
        createdAt: session.createdAt,
        lastUsedAt: session.lastUsedAt,
        current: session.id === currentSessionId,
      }))
      .reverse();
  };

  const revoke = async (userId: string, sessionId: string): Promise<void> => {
    const revoked = await revokeUserSession(db, userId, sessionId, clock());
    if (!revoked) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    realtime.disconnectSessions([sessionId]);
  };

  const revokeOthers = async (userId: string, currentSessionId: string): Promise<void> => {
    realtime.disconnectSessions(
      await revokeOtherUserSessions(db, userId, currentSessionId, clock()),
    );
  };

  const revokeAll = async (userId: string, executor: Database = db): Promise<string[]> =>
    revokeAllUserSessions(executor, userId, clock());

  return { create, resolve, listActive, revoke, revokeOthers, revokeAll };
};

export type SessionService = ReturnType<typeof createSessionService>;
