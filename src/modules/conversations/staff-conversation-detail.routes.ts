import { Router, type RequestHandler } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { z } from '../../lib/zod.js';
import {
  createStaffConversationDetailController,
  type StaffConversationDetailControllerDeps,
} from './staff-conversation-detail.controller.js';

const onlyConversationIds: RequestHandler = (req, _res, next) => {
  if (z.uuid().safeParse(req.params['id']).success) next();
  else next('route');
};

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
