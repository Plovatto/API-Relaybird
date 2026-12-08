import type { Router } from 'express';
import type { Env } from '../../config/env.js';
import type { RateLimitConfig } from '../../config/limits.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { PasswordHasher } from '../../lib/password.js';
import { shouldUseSecureCookie } from '../../lib/session-cookie.js';
import { createRecoveryCodeHasher } from '../../lib/tokens.js';
import { createAuthMiddleware, type AuthMiddleware } from '../../middleware/authenticate.js';
import type { AuditService } from '../audit/index.js';
import { createAccountDeletionService } from './account-deletion.service.js';
import { createAuthRouter } from './auth.routes.js';
import { createLoginAttempts, type LoginAttempts } from './login-attempts.service.js';
import { createAuthService } from './auth.service.js';
import { createSessionService } from './session.service.js';

export interface AuthModuleDeps {
  env: Env;
  db: Database;
  clock: Clock;
  passwordHasher: PasswordHasher;
  userRateLimit: RateLimitConfig;
  audit: AuditService;
}

export interface AuthModule extends AuthMiddleware {
  router: Router;
  loginAttempts: LoginAttempts;
}

export const createAuthModule = ({
  env,
  db,
  clock,
  passwordHasher,
  userRateLimit,
  audit,
}: AuthModuleDeps): AuthModule => {
  const sessions = createSessionService({ db, clock });
  const loginAttempts = createLoginAttempts({ db, clock, passwordHasher });
  const service = createAuthService({
    db,
    passwordHasher,
    recoveryCodeHasher: createRecoveryCodeHasher(env.ENCRYPTION_KEY),
    sessions,
    loginAttempts,
    audit,
  });
  const accountDeletion = createAccountDeletionService({ db, clock, loginAttempts });
  const middleware = createAuthMiddleware(sessions, userRateLimit);
  const router = createAuthRouter({
    service,
    sessions,
    accountDeletion,
    secureCookie: shouldUseSecureCookie(env),
    authenticate: middleware.authenticate,
    requireSession: middleware.requireSession,
  });
  return { router, loginAttempts, ...middleware };
};

export { registerAuthOpenApi } from './auth.openapi.js';
