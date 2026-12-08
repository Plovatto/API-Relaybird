import { Router } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createDocumentsController, type DocumentsControllerDeps } from './documents.controller.js';

export const createDocumentsRouter = (deps: DocumentsControllerDeps): Router => {
  const controller = createDocumentsController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/documents', requirePermission('documents:read'), controller.list);
  router.get(
    '/api/orgs/:orgId/documents/usage',
    requirePermission('documents:read'),
    controller.usage,
  );
  router.get('/api/orgs/:orgId/documents/:id', requirePermission('documents:read'), controller.get);
  router.get(
    '/api/orgs/:orgId/documents/:id/chunks',
    requirePermission('documents:read'),
    controller.listChunks,
  );
  router.patch(
    '/api/orgs/:orgId/documents/:id',
    requirePermission('documents:write'),
    controller.update,
  );
  return router;
};
