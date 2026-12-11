import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createPresenceController, type PresenceControllerDeps } from './presence.controller.js';

export const createPresenceRouter = (deps: PresenceControllerDeps): Router => {
  const controller = createPresenceController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/presence', requirePermission('conversations:read'), controller.list);
  return router;
};
