import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createAuditController, type AuditControllerDeps } from './audit.controller.js';

export const createAuditRouter = (deps: AuditControllerDeps): Router => {
  const controller = createAuditController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/audit', requirePermission('audit:read'), controller.list);
  return router;
};
