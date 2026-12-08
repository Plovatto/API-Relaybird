import type { Router } from 'express';
import type { Env } from '../../config/env.js';
import type { RateLimitConfig } from '../../config/limits.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { PasswordHasher } from '../../lib/password.js';
import { shouldUseSecureCookie } from '../../lib/session-cookie.js';
import { createRecoveryCodeHasher } from '../../lib/tokens.js';
import { createAuthMiddleware, type AuthMiddleware } from '../../middleware/authenticate.js';
import { createAuthRouter } from './auth.routes.js';
import { createAuthService } from './auth.service.js';
import { createSessionService } from './session.service.js';

export interface AuthModuleDeps {
  env: Env;
  db: Database;
  clock: Clock;
  passwordHasher: PasswordHasher;
  userRateLimit: RateLimitConfig;
}

export interface AuthModule extends AuthMiddleware {
  router: Router;
}

export const createAuthModule = ({
  env,
  db,
  clock,
  passwordHasher,
  userRateLimit,
}: AuthModuleDeps): AuthModule => {
  const sessions = createSessionService({ db, clock });
  const service = createAuthService({
    db,
    passwordHasher,
    recoveryCodeHasher: createRecoveryCodeHasher(env.ENCRYPTION_KEY),
    sessions,
  });
  const middleware = createAuthMiddleware(sessions, userRateLimit);
  const router = createAuthRouter({
    service,
    sessions,
    secureCookie: shouldUseSecureCookie(env),
    requireSession: middleware.requireSession,
  });
  return { router, ...middleware };
};

export { registerAuthOpenApi } from './auth.openapi.js';
