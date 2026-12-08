import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { SessionIdParamSchema, SessionListResponseSchema } from './session.model.js';

export const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerSessionOpenApi = (registry: OpenAPIRegistry): void => {
  const listResponse = registry.register('SessionListResponse', SessionListResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/me/sessions',
    summary: 'Active sessions of the signed-in user',
    tags: ['auth'],
    responses: {
      200: {
        description:
          'Active sessions with user agent, approximate IP and last use; current marks the caller.',
        content: { 'application/json': { schema: listResponse } },
      },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/me/sessions',
    summary: 'End every session except the current one',
    tags: ['auth'],
    responses: {
      204: { description: 'All other sessions were revoked.' },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/me/sessions/{id}',
    summary: 'End one of the own sessions',
    description: 'Ending the current session also clears the rb_session cookie.',
    tags: ['auth'],
    request: { params: SessionIdParamSchema },
    responses: {
      204: { description: 'The session was revoked.' },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      404: errorResponse('NOT_FOUND: unknown id or a session of another user.'),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
