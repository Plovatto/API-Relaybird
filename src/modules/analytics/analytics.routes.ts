import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createAnalyticsController,
  type AnalyticsControllerDeps,
} from './analytics.controller.js';

export const createAnalyticsRouter = (deps: AnalyticsControllerDeps): Router => {
  const controller = createAnalyticsController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/analytics', requirePermission('analytics:read'), controller.read);
  return router;
};
