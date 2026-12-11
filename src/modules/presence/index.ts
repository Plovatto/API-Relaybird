import type { Router } from 'express';
import { createPresenceRouter } from './presence.routes.js';
import type { PresenceService } from './presence.service.js';

export const createPresenceModule = (service: PresenceService): { router: Router } => ({
  router: createPresenceRouter({ service }),
});

export { registerPresenceOpenApi } from './presence.openapi.js';
export { createPresenceService, type PresenceService } from './presence.service.js';
