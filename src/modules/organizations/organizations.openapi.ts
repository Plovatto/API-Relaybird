import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { registerOrganizationDeletionOpenApi } from './organization-deletion.openapi.js';
import { registerOwnershipTransferOpenApi } from './ownership-transfer.openapi.js';
import {
  CreateOrganizationBodySchema,
  OrganizationParamsSchema,
  OrganizationResponseSchema,
  UpdateOrganizationBodySchema,
} from './organizations.model.js';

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

  registry.registerPath({
    method: 'post',
    path: '/api/orgs',
    summary: 'Create an organization owned by the signed-in user',
    tags: ['organizations'],
    request: {
      body: { content: { 'application/json': { schema: CreateOrganizationBodySchema } } },
    },
    responses: {
      201: {
        description: 'The new organization, with a unique slug and the caller as owner.',
        content: { 'application/json': { schema: organizationResponse } },
      },
      400: errorResponse('VALIDATION_FAILED: invalid name.'),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      422: errorResponse('LIMIT_ORGANIZATIONS: the user already owns 3 organizations.'),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/orgs/{orgId}',
    summary: 'Update the settings of an organization',
    tags: ['organizations'],
    request: {
      params: OrganizationParamsSchema,
      body: { content: { 'application/json': { schema: UpdateOrganizationBodySchema } } },
    },
    responses: {
      200: {
        description:
          'The updated organization. Requires the org:write permission (owner and admin); the slug never changes.',
        content: { 'application/json': { schema: organizationResponse } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: empty body, invalid name, unknown timezone or unsupported locale.',
      ),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks org:write.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registerOrganizationDeletionOpenApi(registry);
  registerOwnershipTransferOpenApi(registry);
};
