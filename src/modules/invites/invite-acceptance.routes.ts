import { requireNotDemoUser } from '../../middleware/demo-guard.js';
import { Router, type RequestHandler } from 'express';
import {
  createInviteAcceptanceController,
  type InviteAcceptanceControllerDeps,
} from './invite-acceptance.controller.js';

export interface InviteAcceptanceRouterDeps extends InviteAcceptanceControllerDeps {
  previewRateLimit: RequestHandler;
  requireSession: RequestHandler[];
}

export const createInviteAcceptanceRouter = ({
  previewRateLimit,
  requireSession,
  ...deps
}: InviteAcceptanceRouterDeps): Router => {
  const controller = createInviteAcceptanceController(deps);
  const router = Router();
  router.get('/api/invites/:token', previewRateLimit, controller.preview);
  router.post(
    '/api/invites/:token/accept',
    ...requireSession,
    requireNotDemoUser,
    controller.accept,
  );
  return router;
};
