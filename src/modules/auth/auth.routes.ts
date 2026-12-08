import { Router, type RequestHandler } from 'express';
import { createAuthController, type AuthControllerDeps } from './auth.controller.js';

export interface AuthRouterDeps extends AuthControllerDeps {
  requireSession: RequestHandler[];
}

export const createAuthRouter = ({ requireSession, ...deps }: AuthRouterDeps): Router => {
  const controller = createAuthController(deps);
  const router = Router();
  router.post('/api/auth/signup', controller.signup);
  router.get('/api/me', ...requireSession, controller.me);
  return router;
};
