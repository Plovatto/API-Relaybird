import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { DeleteOrganizationBodySchema } from './organization-deletion.model.js';
import { OrganizationParamsSchema } from './organizations.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerOrganizationDeletionOpenApi = (registry: OpenAPIRegistry): void => {
  const body = registry.register('DeleteOrganizationBody', DeleteOrganizationBodySchema);

  registry.registerPath({
    method: 'delete',
    path: '/api/orgs/{orgId}',
    summary: 'Delete the organization after confirming its name and the owner password',
    description:
      'Marks the organization as deleted at once, so every member loses access, and schedules the organization.purge job that removes the row and everything attached to it.',
    tags: ['organizations'],
    request: {
      params: OrganizationParamsSchema,
      body: { content: { 'application/json': { schema: body } } },
    },
    responses: {
      204: { description: 'The organization was deleted and its purge was scheduled.' },
      400: errorResponse('VALIDATION_FAILED: malformed body or the name does not match.'),
      401: errorResponse(
        'UNAUTHENTICATED: no valid session cookie; INVALID_CREDENTIALS: wrong password.',
      ),
      403: errorResponse('FORBIDDEN: only the owner has org:delete.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse(
        'ACCOUNT_LOCKED after 5 failed password checks for the email in 15 minutes, or RATE_LIMITED.',
      ),
    },
  });
};
