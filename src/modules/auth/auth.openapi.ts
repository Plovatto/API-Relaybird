import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { SignupBodySchema, SignupResponseSchema } from './auth.model.js';

export const registerAuthOpenApi = (registry: OpenAPIRegistry): void => {
  const signupBody = registry.register('SignupBody', SignupBodySchema);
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
};
