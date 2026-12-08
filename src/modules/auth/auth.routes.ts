import { Router, type RequestHandler } from 'express';
import { createAuthController, type AuthControllerDeps } from './auth.controller.js';
import { createSessionRouter } from './session.routes.js';
import type { SessionService } from './session.service.js';

export interface AuthRouterDeps extends AuthControllerDeps {
  authenticate: RequestHandler;
  requireSession: RequestHandler[];
  sessions: SessionService;
}

export const createAuthRouter = ({
  authenticate,
  requireSession,
  sessions,
  ...deps
}: AuthRouterDeps): Router => {
  const controller = createAuthController(deps);
  const router = Router();
  router.post('/api/auth/signup', controller.signup);
  router.post('/api/auth/login', controller.login);
  router.post('/api/auth/logout', authenticate, controller.logout);
  router.get('/api/me', ...requireSession, controller.me);
  router.use(createSessionRouter({ sessions, secureCookie: deps.secureCookie, requireSession }));
  return router;
};
