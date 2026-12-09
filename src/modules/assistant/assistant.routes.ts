import { Router, type RequestHandler } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createAssistantController, type AssistantControllerDeps } from './assistant.controller.js';

export interface AssistantRouterDeps extends AssistantControllerDeps {
  playgroundRateLimit: RequestHandler;
}

export const createAssistantRouter = ({
  playgroundRateLimit,
  ...controllerDeps
}: AssistantRouterDeps): Router => {
  const controller = createAssistantController(controllerDeps);
  const router = Router();
  router.get('/api/orgs/:orgId/assistant', requirePermission('assistant:read'), controller.get);
  router.put('/api/orgs/:orgId/assistant', requirePermission('assistant:write'), controller.update);
  router.post(
    '/api/orgs/:orgId/assistant/playground',
    requirePermission('assistant:test'),
    playgroundRateLimit,
    controller.ask,
  );
  return router;
};
