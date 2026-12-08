import type { Request, RequestHandler } from 'express';
import type { RateLimitConfig } from '../config/limits.js';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';
import { readSessionToken } from '../lib/session-cookie.js';
import type { AuthContext } from '../modules/auth/auth.model.js';
import type { SessionService } from '../modules/auth/session.service.js';
import { userRateLimit } from './rate-limit.js';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);

export const getAuth = (req: Request): AuthContext => {
  if (!req.auth) throw unauthenticated();
  return req.auth;
};

export interface AuthMiddleware {
  authenticate: RequestHandler;
  requireSession: RequestHandler[];
}

export const createAuthMiddleware = (
  sessions: SessionService,
  rateLimit: RateLimitConfig,
): AuthMiddleware => {
  const authenticate: RequestHandler = async (req, _res, next) => {
    const token = readSessionToken(req);
    if (token) {
      const auth = await sessions.resolve(token);
      if (auth) req.auth = auth;
    }
    next();
  };

  const requireAuthenticated: RequestHandler = (req, _res, next) => {
    next(req.auth ? undefined : unauthenticated());
  };

  return {
    authenticate,
    requireSession: [authenticate, requireAuthenticated, userRateLimit(rateLimit)],
  };
};
