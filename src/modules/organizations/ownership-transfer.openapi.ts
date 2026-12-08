import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { OrganizationParamsSchema } from './organizations.model.js';
import { TransferOwnershipBodySchema } from './ownership-transfer.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerOwnershipTransferOpenApi = (registry: OpenAPIRegistry): void => {
  const body = registry.register('TransferOwnershipBody', TransferOwnershipBodySchema);

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/transfer-ownership',
    summary: 'Transfer the ownership to an admin after confirming the owner password',
    description:
      'In one transaction the admin becomes the owner and the former owner becomes an admin, so the organization always has exactly one owner. Records org.ownership_transferred.',
    tags: ['organizations'],
    request: {
      params: OrganizationParamsSchema,
      body: { content: { 'application/json': { schema: body } } },
    },
    responses: {
      204: { description: 'The ownership was transferred.' },
      400: errorResponse('VALIDATION_FAILED: malformed body or the member is not an admin.'),
      401: errorResponse(
        'UNAUTHENTICATED: no valid session cookie; INVALID_CREDENTIALS: wrong password.',
      ),
      403: errorResponse('FORBIDDEN: only the owner has org:transfer.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, the user is not a member, or the member id does not belong to this organization.',
      ),
      422: errorResponse('LIMIT_ORGANIZATIONS: the new owner already owns 3 organizations.'),
      429: errorResponse(
        'ACCOUNT_LOCKED after 5 failed password checks for the email in 15 minutes, or RATE_LIMITED.',
      ),
    },
  });
};
