import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createStaffConversationDetailController,
  type StaffConversationDetailControllerDeps,
} from './staff-conversation-detail.controller.js';
import { onlyConversationIds } from './only-conversation-ids.js';

export const createStaffConversationDetailRouter = (
  deps: StaffConversationDetailControllerDeps,
): Router => {
  const controller = createStaffConversationDetailController(deps);
  const router = Router();
  router.get(
    '/api/orgs/:orgId/conversations/:id',
    onlyConversationIds,
    requirePermission('conversations:read'),
    controller.detail,
  );
  router.get(
    '/api/orgs/:orgId/conversations/:id/messages',
    onlyConversationIds,
    requirePermission('conversations:read'),
    controller.olderMessages,
  );
  return router;
};
