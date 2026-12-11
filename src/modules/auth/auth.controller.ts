import type { RequestHandler } from 'express';
import { resolveLocale } from '../../lib/locale.js';
import { DEMO_SESSION_ABSOLUTE_TTL_MS } from '../../config/demo.js';
import { clearSessionCookie, setSessionCookie } from '../../lib/session-cookie.js';
import { getAuth } from '../../middleware/authenticate.js';
import { LoginBodySchema, SignupBodySchema } from './auth.model.js';
import type { AuthService } from './auth.service.js';

export interface AuthControllerDeps {
  service: AuthService;
  secureCookie: boolean;
}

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

  const login: RequestHandler = async (req, res) => {
    const body = LoginBodySchema.parse(req.body);
    const { body: response, sessionToken } = await service.login(body, {
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setSessionCookie(res, sessionToken, secureCookie);
    res.json(response);
  };

  const demoLogin: RequestHandler = async (req, res) => {
    const { body: response, sessionToken } = await service.demoLogin({
      userAgent: req.get('user-agent'),
      ip: req.ip,
    });
    setSessionCookie(res, sessionToken, secureCookie, DEMO_SESSION_ABSOLUTE_TTL_MS);
    res.json(response);
  };

  const logout: RequestHandler = async (req, res) => {
    await service.logout(req.auth);
    clearSessionCookie(res, secureCookie);
    res.status(204).end();
  };

  const me: RequestHandler = async (req, res) => {
    res.json(await service.getMe(getAuth(req).userId));
  };

  return { signup, login, demoLogin, logout, me };
};
