import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createWidgetSettingsController,
  type WidgetSettingsControllerDeps,
} from './widget-settings.controller.js';

export const createWidgetSettingsRouter = (deps: WidgetSettingsControllerDeps): Router => {
  const controller = createWidgetSettingsController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/widget', requirePermission('widget:write'), controller.get);
  router.put('/api/orgs/:orgId/widget', requirePermission('widget:write'), controller.update);
  router.post(
    '/api/orgs/:orgId/widget/rotate-key',
    requirePermission('widget:write'),
    controller.rotateKey,
  );
  return router;
};
