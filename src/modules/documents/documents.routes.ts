import { Router, type RequestHandler } from 'express';
import { requirePermission } from '../../middleware/org-access.js';
import { createDocumentsController, type DocumentsControllerDeps } from './documents.controller.js';

export interface DocumentsRouterDeps extends DocumentsControllerDeps {
  uploadRateLimit: RequestHandler;
}

export const createDocumentsRouter = ({
  uploadRateLimit,
  ...deps
}: DocumentsRouterDeps): Router => {
  const controller = createDocumentsController(deps);
  const router = Router();
  router.get('/api/orgs/:orgId/documents', requirePermission('documents:read'), controller.list);
  router.post(
    '/api/orgs/:orgId/documents',
    requirePermission('documents:write'),
    uploadRateLimit,
    controller.upload,
  );
  router.post(
    '/api/orgs/:orgId/documents/faq-csv',
    requirePermission('documents:write'),
    uploadRateLimit,
    controller.importFaqCsv,
  );
  router.post(
    '/api/orgs/:orgId/documents/url',
    requirePermission('documents:write'),
    uploadRateLimit,
    controller.importUrl,
  );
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
  router.delete(
    '/api/orgs/:orgId/documents/:id',
    requirePermission('documents:write'),
    controller.remove,
  );
  router.post(
    '/api/orgs/:orgId/documents/:id/reprocess',
    requirePermission('documents:write'),
    controller.reprocess,
  );
  router.put(
    '/api/orgs/:orgId/documents/:id/file',
    requirePermission('documents:write'),
    uploadRateLimit,
    controller.replaceFile,
  );
  return router;
};
