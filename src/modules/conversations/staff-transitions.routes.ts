import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import {
  createStaffTransitionsController,
  type StaffTransitionsControllerDeps,
} from './staff-transitions.controller.js';
import { onlyConversationIds } from './only-conversation-ids.js';

export const createStaffTransitionsRouter = (deps: StaffTransitionsControllerDeps): Router => {
  const controller = createStaffTransitionsController(deps);
  const router = Router();
  const routes = {
    claim: controller.claim,
    release: controller.release,
    'return-to-ai': controller.returnToAi,
    close: controller.close,
  };
  for (const [action, handler] of Object.entries(routes)) {
    router.post(
      `/api/orgs/:orgId/conversations/:id/${action}`,
      onlyConversationIds,
      requirePermission('conversations:handle'),
      handler,
    );
  }
  return router;
};
