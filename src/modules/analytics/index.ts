import type { Router } from 'express';
import { createAnalyticsRouter } from './analytics.routes.js';
import { createAnalyticsService, type AnalyticsServiceDeps } from './analytics.service.js';

export const createAnalyticsModule = (deps: AnalyticsServiceDeps): { router: Router } => ({
  router: createAnalyticsRouter({ service: createAnalyticsService(deps) }),
});

export { registerAnalyticsOpenApi } from './analytics.openapi.js';
