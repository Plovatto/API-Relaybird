import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { resolveLocale } from '../../lib/locale.js';
import { setSessionCookie } from '../../lib/session-cookie.js';
import { SignupBodySchema } from './auth.model.js';
import type { AuthService } from './auth.service.js';

export interface AuthControllerDeps {
  service: AuthService;
  secureCookie: boolean;
}

const currentUserId = (req: Request): string => {
  if (!req.auth) {
    throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
  }
  return req.auth.userId;
};

export const createAuthController = ({ service, secureCookie }: AuthControllerDeps) => {
  const signup: RequestHandler = async (req, res) => {
    const body = SignupBodySchema.parse(req.body);
    const { body: response, sessionToken } = await service.signup(body, {
      locale: resolveLocale(req.get('accept-language')),
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setSessionCookie(res, sessionToken, secureCookie);
    res.status(201).json(response);
  };

  const me: RequestHandler = async (req, res) => {
    res.json(await service.getMe(currentUserId(req)));
  };

  return { signup, me };
};
