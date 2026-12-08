import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import { createAuditRouter } from './audit.routes.js';
import type { AuditService } from './audit.service.js';

export interface AuditModuleDeps {
  db: Database;
  service: AuditService;
}

export const createAuditModule = (deps: AuditModuleDeps): { router: Router } => ({
  router: createAuditRouter(deps),
});

export { registerAuditOpenApi } from './audit.openapi.js';
export { createAuditService, type AuditService } from './audit.service.js';
