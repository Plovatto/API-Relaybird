import type { RequestHandler, Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { LoginAttempts } from '../auth/login-attempts.service.js';
import { createOrganizationDeletionService } from './organization-deletion.service.js';
import { createOrganizationsRouter } from './organizations.routes.js';
import { createOrganizationsService } from './organizations.service.js';

export interface OrganizationsModuleDeps {
  db: Database;
  clock: Clock;
  loginAttempts: LoginAttempts;
  requireSession: RequestHandler[];
}

export interface OrganizationsModule {
  router: Router;
}

export const createOrganizationsModule = ({
  db,
  clock,
  loginAttempts,
  requireSession,
}: OrganizationsModuleDeps): OrganizationsModule => {
  const service = createOrganizationsService({ db });
  const deletion = createOrganizationDeletionService({ db, clock, loginAttempts });
  return { router: createOrganizationsRouter({ service, deletion, requireSession }) };
};

export { registerOrganizationsOpenApi } from './organizations.openapi.js';
export {
  createOrganizationPurgeHandler,
  ORGANIZATION_PURGE_JOB,
} from './organization-deletion.job.js';
