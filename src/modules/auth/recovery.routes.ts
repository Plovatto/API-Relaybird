import { Router, type RequestHandler } from 'express';
import { requireNotDemoUser } from '../../middleware/demo-guard.js';
import { createRecoveryController, type RecoveryControllerDeps } from './recovery.controller.js';

export interface RecoveryRouterDeps extends RecoveryControllerDeps {
  requireSession: RequestHandler[];
}

export const createRecoveryRouter = ({ requireSession, ...deps }: RecoveryRouterDeps): Router => {
  const controller = createRecoveryController(deps);
  const router = Router();
  router.post('/api/auth/recover', controller.recover);
  router.post(
    '/api/me/recovery-codes',
    ...requireSession,
    requireNotDemoUser,
    controller.regenerateCodes,
  );
  return router;
};
