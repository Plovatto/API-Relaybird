import { Router, type RequestHandler } from 'express';
import { DEMO_LOGIN_RATE_LIMIT } from '../../config/demo.js';
import { globalRateLimit } from '../../middleware/rate-limit.js';
import { createAccountDeletionRouter } from './account-deletion.routes.js';
import type { AccountDeletionService } from './account-deletion.service.js';
import { createAccountExportRouter } from './account-export.routes.js';
import type { AccountExportService } from './account-export.service.js';
import { createAuthController, type AuthControllerDeps } from './auth.controller.js';
import { createProfileRouter } from './profile.routes.js';
import type { ProfileService } from './profile.service.js';
import { createRecoveryRouter } from './recovery.routes.js';
import type { RecoveryService } from './recovery.service.js';
import { createSessionRouter } from './session.routes.js';
import type { SessionService } from './session.service.js';

export interface AuthRouterDeps extends AuthControllerDeps {
  authenticate: RequestHandler;
  requireSession: RequestHandler[];
  sessions: SessionService;
  accountDeletion: AccountDeletionService;
  accountExport: AccountExportService;
  profile: ProfileService;
  recovery: RecoveryService;
}

export const createAuthRouter = ({
  authenticate,
  requireSession,
  sessions,
  accountDeletion,
  accountExport,
  profile,
  recovery,
  ...deps
}: AuthRouterDeps): Router => {
  const controller = createAuthController(deps);
  const router = Router();
  router.post('/api/auth/signup', controller.signup);
  router.post('/api/auth/login', controller.login);
  router.post('/api/auth/demo', globalRateLimit(DEMO_LOGIN_RATE_LIMIT), controller.demoLogin);
  router.post('/api/auth/logout', authenticate, controller.logout);
  router.get('/api/me', ...requireSession, controller.me);
  router.use(
    createProfileRouter({ service: profile, secureCookie: deps.secureCookie, requireSession }),
  );
  router.use(createRecoveryRouter({ recovery, secureCookie: deps.secureCookie, requireSession }));
  router.use(createSessionRouter({ sessions, secureCookie: deps.secureCookie, requireSession }));
  router.use(createAccountExportRouter({ accountExport, requireSession }));
  router.use(
    createAccountDeletionRouter({
      accountDeletion,
      secureCookie: deps.secureCookie,
      requireSession,
    }),
  );
  return router;
};
