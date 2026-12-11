import { requireNotDemoUser } from '../../middleware/demo-guard.js';
import { Router, type RequestHandler } from 'express';
import {
  createAccountDeletionController,
  type AccountDeletionControllerDeps,
} from './account-deletion.controller.js';

export interface AccountDeletionRouterDeps extends AccountDeletionControllerDeps {
  requireSession: RequestHandler[];
}

export const createAccountDeletionRouter = ({
  requireSession,
  ...deps
}: AccountDeletionRouterDeps): Router => {
  const controller = createAccountDeletionController(deps);
  const router = Router();
  router.delete('/api/me', ...requireSession, requireNotDemoUser, controller.remove);
  return router;
};
