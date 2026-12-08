import { v7 as uuidv7 } from 'uuid';
import {
  MAX_ACTIVE_SESSIONS,
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
  SESSION_TOUCH_INTERVAL_MS,
  USER_AGENT_MAX_LENGTH,
} from '../../config/session.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { approximateIp } from '../../lib/ip.js';
import { generateSessionToken, hashToken } from '../../lib/tokens.js';
import type { AuthContext, ClientContext } from './auth.model.js';
import {
  findSessionByTokenHash,
  insertSession,
  listActiveSessionsByRecency,
  revokeSessions,
  touchSession,
} from './session.repository.js';

export interface SessionServiceDeps {
  db: Database;
  clock: Clock;
}

export const createSessionService = ({ db, clock }: SessionServiceDeps) => {
  const create = async (
    userId: string,
    client: ClientContext,
    executor: Database = db,
  ): Promise<string> => {
    const now = clock();
    const active = await listActiveSessionsByRecency(executor, userId, now);
    const excess = active.length - (MAX_ACTIVE_SESSIONS - 1);
    if (excess > 0) {
      await revokeSessions(
        executor,
        active.slice(0, excess).map((session) => session.id),
        now,
      );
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
      expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS),
    });
    return token;
  };

  const resolve = async (token: string): Promise<AuthContext | undefined> => {
    const now = clock();
    const session = await findSessionByTokenHash(db, hashToken(token));
    if (!session || session.revokedAt !== null || session.userDeletedAt !== null) return undefined;
    const idleMs = now.getTime() - session.lastUsedAt.getTime();
    if (session.expiresAt <= now || idleMs >= SESSION_IDLE_TTL_MS) return undefined;
    if (idleMs >= SESSION_TOUCH_INTERVAL_MS) {
      await touchSession(db, session.id, now, new Date(now.getTime() - SESSION_TOUCH_INTERVAL_MS));
    }
    return { userId: session.userId, sessionId: session.id };
  };

  return { create, resolve };
};

export type SessionService = ReturnType<typeof createSessionService>;
