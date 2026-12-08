import { Router, type RequestHandler } from 'express';
import { createLoadMembership, requirePermission } from '../../middleware/org-access.js';
import {
  createOrganizationsController,
  type OrganizationsControllerDeps,
} from './organizations.controller.js';

export interface OrganizationsRouterDeps extends OrganizationsControllerDeps {
  requireSession: RequestHandler[];
}

export const createOrganizationsRouter = ({
  requireSession,
  ...deps
}: OrganizationsRouterDeps): Router => {
  const controller = createOrganizationsController(deps);
  const router = Router();
  router.use(
    '/api/orgs/:orgId',
    ...requireSession,
    createLoadMembership(deps.service.resolveMembership),
  );
  router.get('/api/orgs/:orgId', requirePermission('org:read'), controller.get);
  return router;
};
