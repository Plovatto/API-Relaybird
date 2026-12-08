import { Router, type RequestHandler } from 'express';
import { createAuthController, type AuthControllerDeps } from './auth.controller.js';
import { createSessionRouter } from './session.routes.js';
import type { SessionService } from './session.service.js';

export interface AuthRouterDeps extends AuthControllerDeps {
  requireSession: RequestHandler[];
  sessions: SessionService;
}

export const createAuthRouter = ({ requireSession, sessions, ...deps }: AuthRouterDeps): Router => {
  const controller = createAuthController(deps);
  const router = Router();
  router.post('/api/auth/signup', controller.signup);
  router.get('/api/me', ...requireSession, controller.me);
  router.use(createSessionRouter({ sessions, secureCookie: deps.secureCookie, requireSession }));
  return router;
};
