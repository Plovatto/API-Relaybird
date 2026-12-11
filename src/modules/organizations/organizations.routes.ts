import { Router, type RequestHandler } from 'express';
import { requireNotDemoUser } from '../../middleware/demo-guard.js';
import { createLoadMembership, requirePermission } from '../../middleware/org-access.js';
import {
  createOrganizationsController,
  type OrganizationsControllerDeps,
} from './organizations.controller.js';
import {
  createOrganizationDeletionController,
  type OrganizationDeletionControllerDeps,
} from './organization-deletion.controller.js';
import {
  createOwnershipTransferController,
  type OwnershipTransferControllerDeps,
} from './ownership-transfer.controller.js';

export interface OrganizationsRouterDeps
  extends
    OrganizationsControllerDeps,
    OrganizationDeletionControllerDeps,
    OwnershipTransferControllerDeps {
  requireSession: RequestHandler[];
}

export const createOrganizationsRouter = ({
  requireSession,
  ...deps
}: OrganizationsRouterDeps): Router => {
  const controller = createOrganizationsController(deps);
  const deletionController = createOrganizationDeletionController(deps);
  const transferController = createOwnershipTransferController(deps);
  const router = Router();
  router.post('/api/orgs', ...requireSession, requireNotDemoUser, controller.create);
  router.use(
    '/api/orgs/:orgId',
    ...requireSession,
    createLoadMembership(deps.service.resolveMembership),
  );
  router.get('/api/orgs/:orgId', requirePermission('org:read'), controller.get);
  router.patch('/api/orgs/:orgId', requirePermission('org:write'), controller.update);
  router.delete('/api/orgs/:orgId', requirePermission('org:delete'), deletionController.remove);
  router.post(
    '/api/orgs/:orgId/transfer-ownership',
    requirePermission('org:transfer'),
    transferController.transfer,
  );
  return router;
};
