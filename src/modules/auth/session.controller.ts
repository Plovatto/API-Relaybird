import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { clearSessionCookie } from '../../lib/session-cookie.js';
import { SessionIdParamSchema, type SessionListResponse } from './session.model.js';
import type { SessionService } from './session.service.js';

export interface SessionControllerDeps {
  sessions: SessionService;
  secureCookie: boolean;
}

const currentAuth = (req: Request) => {
  if (!req.auth) {
    throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
  }
  return req.auth;
};

export const createSessionController = ({ sessions, secureCookie }: SessionControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    const { userId, sessionId } = currentAuth(req);
    const active = await sessions.listActive(userId, sessionId);
    const body: SessionListResponse = {
      items: active.map((session) => ({
        ...session,
        createdAt: session.createdAt.toISOString(),
        lastUsedAt: session.lastUsedAt.toISOString(),
      })),
      nextCursor: null,
    };
    res.json(body);
  };

  const revoke: RequestHandler = async (req, res) => {
    const { userId, sessionId } = currentAuth(req);
    const parsed = SessionIdParamSchema.safeParse(req.params);
    if (!parsed.success) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    await sessions.revoke(userId, parsed.data.id);
    if (parsed.data.id === sessionId) clearSessionCookie(res, secureCookie);
    res.status(204).end();
  };

  const revokeOthers: RequestHandler = async (req, res) => {
    const { userId, sessionId } = currentAuth(req);
    await sessions.revokeOthers(userId, sessionId);
    res.status(204).end();
  };

  return { list, revoke, revokeOthers };
};
