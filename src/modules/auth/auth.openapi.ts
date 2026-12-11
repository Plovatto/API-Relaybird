import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  DemoLoginResponseSchema,
  LoginBodySchema,
  LoginResponseSchema,
  MeResponseSchema,
  SignupBodySchema,
  SignupResponseSchema,
} from './auth.model.js';
import { registerAccountDeletionOpenApi } from './account-deletion.openapi.js';
import { registerAccountExportOpenApi } from './account-export.openapi.js';
import { registerProfileOpenApi } from './profile.openapi.js';
import { registerRecoveryOpenApi } from './recovery.openapi.js';
import { registerSessionOpenApi } from './session.openapi.js';

export const registerAuthOpenApi = (registry: OpenAPIRegistry): void => {
  registerSessionOpenApi(registry);
  registerAccountDeletionOpenApi(registry);
  registerAccountExportOpenApi(registry);
  registerProfileOpenApi(registry);
  registerRecoveryOpenApi(registry);
  const signupBody = registry.register('SignupBody', SignupBodySchema);
  const loginBody = registry.register('LoginBody', LoginBodySchema);
  const loginResponse = registry.register('LoginResponse', LoginResponseSchema);
  const demoLoginResponse = registry.register('DemoLoginResponse', DemoLoginResponseSchema);
  const meResponse = registry.register('MeResponse', MeResponseSchema);
  const signupResponse = registry.register('SignupResponse', SignupResponseSchema);

  registry.registerPath({
    method: 'post',
    path: '/api/auth/signup',
    summary: 'Create an account, its organization and a session',
    tags: ['auth'],
    request: { body: { content: { 'application/json': { schema: signupBody } } } },
    responses: {
      201: {
        description:
          'Account created. Sets the rb_session cookie and returns the recovery codes once.',
        content: { 'application/json': { schema: signupResponse } },
      },
      400: {
        description: 'VALIDATION_FAILED or PASSWORD_TOO_COMMON.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
      409: {
        description: 'EMAIL_TAKEN.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/auth/login',
    summary: 'Sign in with email and password',
    tags: ['auth'],
    request: { body: { content: { 'application/json': { schema: loginBody } } } },
    responses: {
      200: {
        description: 'Signed in. Sets a new rb_session cookie.',
        content: { 'application/json': { schema: loginResponse } },
      },
      400: {
        description: 'VALIDATION_FAILED.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
      401: {
        description: 'INVALID_CREDENTIALS: wrong password or unknown email.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
      429: {
        description:
          'ACCOUNT_LOCKED after 5 failures for the email in 15 minutes, or RATE_LIMITED after 20 failures from the IP. Retry-After and details.retryAfterSeconds say when to retry.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/auth/demo',
    summary: 'Sign in as the agent of the demo organization with one click',
    tags: ['auth'],
    responses: {
      200: {
        description:
          'Signed in as the demo agent. Sets an rb_session cookie that expires after 2 hours idle or 8 hours in total.',
        content: { 'application/json': { schema: demoLoginResponse } },
      },
      404: {
        description: 'NOT_FOUND: the demo is disabled or not set up.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
      429: {
        description: 'RATE_LIMITED: more than 10 demo logins per hour from this IP.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/auth/logout',
    summary: 'Revoke the current session and clear the cookie',
    tags: ['auth'],
    responses: {
      204: { description: 'Signed out. Also answered when there was no valid session.' },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/me',
    summary: 'Profile and organization memberships of the signed-in user',
    tags: ['auth'],
    responses: {
      200: {
        description: 'The profile and the memberships with their roles.',
        content: { 'application/json': { schema: meResponse } },
      },
      401: {
        description: 'UNAUTHENTICATED: no valid session cookie.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
      429: {
        description: 'RATE_LIMITED: more than 300 requests per minute for this user.',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
      },
    },
  });
};
