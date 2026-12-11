import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createConversationDeletionController,
  type ConversationDeletionControllerDeps,
} from './conversation-deletion.controller.js';
import { onlyConversationIds } from './only-conversation-ids.js';

export const createConversationDeletionRouter = (
  deps: ConversationDeletionControllerDeps,
): Router => {
  const controller = createConversationDeletionController(deps);
  const router = Router();
  router.delete(
    '/api/orgs/:orgId/conversations/:id',
    onlyConversationIds,
    requirePermission('conversations:delete'),
    controller.remove,
  );
  return router;
};
