import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createAssistantController, type AssistantControllerDeps } from './assistant.controller.js';

export const createAssistantRouter = (deps: AssistantControllerDeps): Router => {
  const controller = createAssistantController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/assistant', requirePermission('assistant:read'), controller.get);
  router.put('/api/orgs/:orgId/assistant', requirePermission('assistant:write'), controller.update);
  return router;
};
