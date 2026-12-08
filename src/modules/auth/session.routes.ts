import { Router, type RequestHandler } from 'express';
import { createSessionController, type SessionControllerDeps } from './session.controller.js';

export interface SessionRouterDeps extends SessionControllerDeps {
  requireSession: RequestHandler[];
}

export const createSessionRouter = ({ requireSession, ...deps }: SessionRouterDeps): Router => {
  const controller = createSessionController(deps);
  const router = Router();
  router.get('/api/me/sessions', ...requireSession, controller.list);
  router.delete('/api/me/sessions', ...requireSession, controller.revokeOthers);
  router.delete('/api/me/sessions/:id', ...requireSession, controller.revoke);
  return router;
};
