import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createWebhookEndpointsController,
  type WebhookEndpointsControllerDeps,
} from './webhook-endpoints.controller.js';

export const createWebhookEndpointsRouter = (deps: WebhookEndpointsControllerDeps): Router => {
  const controller = createWebhookEndpointsController(deps);
  const guard = requirePermission('webhooks:write');
  const router = Router();
  router.get('/api/orgs/:orgId/webhooks', guard, controller.list);
  router.post('/api/orgs/:orgId/webhooks', guard, controller.create);
  router.get('/api/orgs/:orgId/webhooks/:id', guard, controller.get);
  router.patch('/api/orgs/:orgId/webhooks/:id', guard, controller.update);
  router.delete('/api/orgs/:orgId/webhooks/:id', guard, controller.remove);
  router.post('/api/orgs/:orgId/webhooks/:id/rotate-secret', guard, controller.rotateSecret);
  return router;
};
