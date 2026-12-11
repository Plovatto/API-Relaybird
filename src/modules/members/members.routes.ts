import { Router } from 'express';
import { requirePermission, requireWritableOrganization } from '../../middleware/org-access.js';
import { createMembersController, type MembersControllerDeps } from './members.controller.js';

export const createMembersRouter = (deps: MembersControllerDeps): Router => {
  const controller = createMembersController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/members', requirePermission('members:read'), controller.list);
  router.post('/api/orgs/:orgId/members/me/leave', requireWritableOrganization, controller.leave);
  router.patch('/api/orgs/:orgId/members/me', requireWritableOrganization, controller.renameSelf);
  router.patch(
    '/api/orgs/:orgId/members/:memberId',
    requirePermission('members:write'),
    controller.update,
  );
  router.delete(
    '/api/orgs/:orgId/members/:memberId',
    requirePermission('members:write'),
    controller.remove,
  );
  return router;
};
