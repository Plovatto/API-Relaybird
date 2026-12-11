import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createStaffConversationsController,
  type StaffConversationsControllerDeps,
} from './staff-conversations.controller.js';

export const createStaffConversationsRouter = (deps: StaffConversationsControllerDeps): Router => {
  const controller = createStaffConversationsController(deps);
  const router = Router();
  router.get(
    '/api/orgs/:orgId/conversations',
    requirePermission('conversations:read'),
    controller.list,
  );
  router.get(
    '/api/orgs/:orgId/conversations/counts',
    requirePermission('conversations:read'),
    controller.counts,
  );
  return router;
};
