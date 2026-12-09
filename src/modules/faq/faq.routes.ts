import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createFaqController, type FaqControllerDeps } from './faq.controller.js';

export const createFaqRouter = (deps: FaqControllerDeps): Router => {
  const controller = createFaqController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/faq', requirePermission('documents:read'), controller.list);
  router.post('/api/orgs/:orgId/faq', requirePermission('documents:write'), controller.create);
  router.patch('/api/orgs/:orgId/faq/:id', requirePermission('documents:write'), controller.update);
  router.delete(
    '/api/orgs/:orgId/faq/:id',
    requirePermission('documents:write'),
    controller.remove,
  );
  return router;
};
