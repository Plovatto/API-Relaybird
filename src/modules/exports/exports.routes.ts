import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createExportsController, type ExportsControllerDeps } from './exports.controller.js';

export const createExportsRouter = (deps: ExportsControllerDeps): Router => {
  const controller = createExportsController(deps);
  const router = Router();
  router.post(
    '/api/orgs/:orgId/exports/conversations',
    requirePermission('conversations:export'),
    controller.create,
  );
  router.get(
    '/api/orgs/:orgId/exports/:id',
    requirePermission('conversations:export'),
    controller.get,
  );
  router.get(
    '/api/orgs/:orgId/exports/:id/download',
    requirePermission('conversations:export'),
    controller.download,
  );
  return router;
};
