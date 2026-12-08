import type { RequestHandler, Router } from 'express';
import type { Database } from '../../database/client.js';
import { createOrganizationsRouter } from './organizations.routes.js';
import { createOrganizationsService } from './organizations.service.js';

export interface OrganizationsModuleDeps {
  db: Database;
  requireSession: RequestHandler[];
}

export interface OrganizationsModule {
  router: Router;
}

export const createOrganizationsModule = ({
  db,
  requireSession,
}: OrganizationsModuleDeps): OrganizationsModule => {
  const service = createOrganizationsService({ db });
  return { router: createOrganizationsRouter({ service, requireSession }) };
};

export { registerOrganizationsOpenApi } from './organizations.openapi.js';
