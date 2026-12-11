import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createWebhookDeliveriesController,
  type WebhookDeliveriesControllerDeps,
} from './webhook-deliveries.controller.js';

export const createWebhookDeliveriesRouter = (deps: WebhookDeliveriesControllerDeps): Router => {
  const controller = createWebhookDeliveriesController(deps);
  const guard = requirePermission('webhooks:write');
  const router = Router();
  router.get('/api/orgs/:orgId/webhooks/:id/deliveries', guard, controller.list);
  router.post(
    '/api/orgs/:orgId/webhooks/:id/deliveries/:deliveryId/redeliver',
    guard,
    controller.redeliver,
  );
  router.post('/api/orgs/:orgId/webhooks/:id/test', guard, controller.sendTest);
  return router;
};
