import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { OrganizationParamsSchema, OrganizationResponseSchema } from './organizations.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerOrganizationsOpenApi = (registry: OpenAPIRegistry): void => {
  const organizationResponse = registry.register('Organization', OrganizationResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}',
    summary: 'Data of an organization the signed-in user belongs to',
    tags: ['organizations'],
    request: { params: OrganizationParamsSchema },
    responses: {
      200: {
        description: 'The organization. Requires the org:read permission (owner and admin).',
        content: { 'application/json': { schema: organizationResponse } },
      },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks org:read.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
