import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createInvitesController, type InvitesControllerDeps } from './invites.controller.js';

export const createInvitesRouter = (deps: InvitesControllerDeps): Router => {
  const controller = createInvitesController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/invites', requirePermission('members:write'), controller.list);
  router.post('/api/orgs/:orgId/invites', requirePermission('members:write'), controller.create);
  router.delete(
    '/api/orgs/:orgId/invites/:id',
    requirePermission('members:write'),
    controller.revoke,
  );
  return router;
};
