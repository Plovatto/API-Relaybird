import type { RequestHandler, Router } from 'express';
import type { RateLimitConfig } from '../../config/limits.js';
import { globalRateLimit } from '../../middleware/rate-limit.js';
import { createInviteAcceptanceRouter } from './invite-acceptance.routes.js';
import { createInviteAcceptanceService } from './invite-acceptance.service.js';
import { createInvitesRouter } from './invites.routes.js';
import { createInvitesService, type InvitesServiceDeps } from './invites.service.js';

export interface InvitesModuleDeps extends InvitesServiceDeps {
  requireSession: RequestHandler[];
  previewRateLimit: RateLimitConfig;
}

export const createInvitesModule = ({
  requireSession,
  previewRateLimit,
  ...deps
}: InvitesModuleDeps): { router: Router } => {
  const router = createInvitesRouter({ service: createInvitesService(deps) });
  router.use(
    createInviteAcceptanceRouter({
      service: createInviteAcceptanceService(deps),
      requireSession,
      previewRateLimit: globalRateLimit(previewRateLimit),
    }),
  );
  return { router };
};

export { registerInvitesOpenApi } from './invites.openapi.js';
export { countSeatsInUse } from './invites.repository.js';
