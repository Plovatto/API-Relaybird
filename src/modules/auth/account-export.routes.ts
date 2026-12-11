import { Router, type RequestHandler } from 'express';
import { requireNotDemoUser } from '../../middleware/demo-guard.js';
import {
  createAccountExportController,
  type AccountExportControllerDeps,
} from './account-export.controller.js';

export interface AccountExportRouterDeps extends AccountExportControllerDeps {
  requireSession: RequestHandler[];
}

export const createAccountExportRouter = ({
  requireSession,
  ...deps
}: AccountExportRouterDeps): Router => {
  const controller = createAccountExportController(deps);
  const router = Router();
  router.get('/api/me/export', ...requireSession, requireNotDemoUser, controller.download);
  return router;
};
