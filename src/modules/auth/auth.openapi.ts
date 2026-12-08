import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { registerSessionOpenApi } from './session.openapi.js';
import { MeResponseSchema, SignupBodySchema, SignupResponseSchema } from './auth.model.js';

export const registerAuthOpenApi = (registry: OpenAPIRegistry): void => {
  registerSessionOpenApi(registry);
  const signupBody = registry.register('SignupBody', SignupBodySchema);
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
