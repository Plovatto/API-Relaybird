import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createBillingController, type BillingControllerDeps } from './billing.controller.js';

export const createBillingRouter = (deps: BillingControllerDeps): Router => {
  const controller = createBillingController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/billing', requirePermission('billing:read'), controller.overview);
  return router;
};
