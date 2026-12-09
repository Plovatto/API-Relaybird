import { Router, type RequestHandler } from 'express';
import { createProfileController, type ProfileControllerDeps } from './profile.controller.js';

export interface ProfileRouterDeps extends ProfileControllerDeps {
  requireSession: RequestHandler[];
}

export const createProfileRouter = ({ requireSession, ...deps }: ProfileRouterDeps): Router => {
  const controller = createProfileController(deps);
  const router = Router();
  router.patch('/api/me', ...requireSession, controller.update);
  router.post('/api/me/password', ...requireSession, controller.changePassword);
  return router;
};
