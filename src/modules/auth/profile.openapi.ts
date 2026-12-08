import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  ChangePasswordBodySchema,
  ProfileResponseSchema,
  UpdateProfileBodySchema,
} from './profile.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerProfileOpenApi = (registry: OpenAPIRegistry): void => {
  const updateBody = registry.register('UpdateProfileBody', UpdateProfileBodySchema);
  const passwordBody = registry.register('ChangePasswordBody', ChangePasswordBodySchema);
  const response = registry.register('ProfileResponse', ProfileResponseSchema);

  registry.registerPath({
    method: 'patch',
    path: '/api/me',
    summary: 'Update the name, language or theme of the signed-in user',
    tags: ['auth'],
    request: { body: { content: { 'application/json': { schema: updateBody } } } },
    responses: {
      200: {
        description: 'The updated profile.',
        content: { 'application/json': { schema: response } },
      },
      400: errorResponse('VALIDATION_FAILED: empty body, short name or unknown locale or theme.'),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/me/password',
    summary: 'Change the password after confirming the current one',
    description:
      'Revokes every session of the user, including the current one, and sets a new rb_session cookie.',
    tags: ['auth'],
    request: { body: { content: { 'application/json': { schema: passwordBody } } } },
    responses: {
      200: {
        description: 'Password changed. Sets a new rb_session cookie.',
        content: { 'application/json': { schema: response } },
      },
      400: errorResponse('VALIDATION_FAILED or PASSWORD_TOO_COMMON.'),
      401: errorResponse(
        'UNAUTHENTICATED: no valid session cookie. INVALID_CREDENTIALS: wrong current password, counted toward the account lock.',
      ),
      429: errorResponse('ACCOUNT_LOCKED or RATE_LIMITED, with Retry-After.'),
    },
  });
};
