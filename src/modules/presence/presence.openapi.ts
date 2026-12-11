import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { PresenceListResponseSchema, PresenceParamsSchema } from './presence.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerPresenceOpenApi = (registry: OpenAPIRegistry): void => {
  const response = registry.register('PresenceListResponse', PresenceListResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/presence',
    summary: 'Presence of the members of an organization',
    tags: ['presence'],
    request: { params: PresenceParamsSchema },
    responses: {
      200: {
        description:
          'Every member with the effective display name, the status (online, away or offline) and the last time the member was seen. A member turns offline 2 minutes after the last socket closed. Requires conversations:read (every role).',
        content: { 'application/json': { schema: response } },
      },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks conversations:read.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
