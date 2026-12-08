import type { Router } from 'express';
import { createInvitesRouter } from './invites.routes.js';
import { createInvitesService, type InvitesServiceDeps } from './invites.service.js';

export const createInvitesModule = (deps: InvitesServiceDeps): { router: Router } => ({
  router: createInvitesRouter({ service: createInvitesService(deps) }),
});

export { registerInvitesOpenApi } from './invites.openapi.js';
