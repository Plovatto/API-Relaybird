import type { Router } from 'express';
import type { Env } from '../../config/env.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { PasswordHasher } from '../../lib/password.js';
import { shouldUseSecureCookie } from '../../lib/session-cookie.js';
import { createRecoveryCodeHasher } from '../../lib/tokens.js';
import { createAuthRouter } from './auth.routes.js';
import { createAuthService } from './auth.service.js';
import { createSessionService } from './session.service.js';

export interface AuthModuleDeps {
  env: Env;
  db: Database;
  clock: Clock;
  passwordHasher: PasswordHasher;
}

export interface AuthModule {
  router: Router;
}

export const createAuthModule = ({
  env,
  db,
  clock,
  passwordHasher,
}: AuthModuleDeps): AuthModule => {
  const sessions = createSessionService({ db, clock });
  const service = createAuthService({
    db,
    passwordHasher,
    recoveryCodeHasher: createRecoveryCodeHasher(env.ENCRYPTION_KEY),
    sessions,
  });
  return { router: createAuthRouter({ service, secureCookie: shouldUseSecureCookie(env) }) };
};

export { registerAuthOpenApi } from './auth.openapi.js';
