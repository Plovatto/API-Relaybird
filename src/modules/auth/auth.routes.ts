import { Router } from 'express';
import { createAuthController, type AuthControllerDeps } from './auth.controller.js';

export const createAuthRouter = (deps: AuthControllerDeps): Router => {
  const controller = createAuthController(deps);
  const router = Router();
  router.post('/api/auth/signup', controller.signup);
  return router;
};
