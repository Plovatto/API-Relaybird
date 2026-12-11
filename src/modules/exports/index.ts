import type { Router } from 'express';
import { createExportsRouter } from './exports.routes.js';
import { createExportsService, type ExportsServiceDeps } from './exports.service.js';

export const createExportsModule = (deps: ExportsServiceDeps): { router: Router } => ({
  router: createExportsRouter({ service: createExportsService(deps) }),
});

export { createConversationExportHandler } from './exports.job.js';
export { EXPORT_JOB_TYPE } from './exports.model.js';
export { registerExportsOpenApi } from './exports.openapi.js';
