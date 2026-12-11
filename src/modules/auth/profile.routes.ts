import { Router, type RequestHandler } from 'express';
import { requireNotDemoUser } from '../../middleware/demo-guard.js';
import { createProfileController, type ProfileControllerDeps } from './profile.controller.js';

export interface ProfileRouterDeps extends ProfileControllerDeps {
  requireSession: RequestHandler[];
}

export const createProfileRouter = ({ requireSession, ...deps }: ProfileRouterDeps): Router => {
  const controller = createProfileController(deps);
  const router = Router();
  router.patch('/api/me', ...requireSession, controller.update);
  router.post('/api/me/password', ...requireSession, requireNotDemoUser, controller.changePassword);
  return router;
};
