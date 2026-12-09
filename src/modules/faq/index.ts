import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AuditService } from '../audit/index.js';
import { createFaqRouter } from './faq.routes.js';
import { createFaqService } from './faq.service.js';

export interface FaqModuleDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  realtime?: RealtimeHub;
}

export const createFaqModule = (deps: FaqModuleDeps): { router: Router } => ({
  router: createFaqRouter({ service: createFaqService(deps) }),
});

export { registerFaqOpenApi } from './faq.openapi.js';
