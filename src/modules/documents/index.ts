import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { createDocumentsRouter } from './documents.routes.js';
import { createDocumentsService } from './documents.service.js';

export interface DocumentsModuleDeps {
  db: Database;
  clock: Clock;
}

export const createDocumentsModule = (deps: DocumentsModuleDeps): { router: Router } => ({
  router: createDocumentsRouter({ service: createDocumentsService(deps) }),
});

export { registerDocumentsOpenApi } from './documents.openapi.js';
