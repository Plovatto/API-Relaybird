import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  CreateInviteBodySchema,
  CreateInviteResponseSchema,
  InviteListResponseSchema,
  InviteOrganizationParamsSchema,
  InviteParamsSchema,
} from './invites.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerInvitesOpenApi = (registry: OpenAPIRegistry): void => {
  const listResponse = registry.register('InviteListResponse', InviteListResponseSchema);
  const createResponse = registry.register('CreateInviteResponse', CreateInviteResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/invites',
    summary: 'Pending invites of an organization',
    tags: ['invites'],
    request: { params: InviteOrganizationParamsSchema },
    responses: {
      200: {
        description:
          'Pending invites, newest first. Never includes the token. Requires the members:write permission (owner and admin).',
        content: { 'application/json': { schema: listResponse } },
      },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks members:write.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/invites',
    summary: 'Create an invite link valid for 7 days',
    tags: ['invites'],
    request: {
      params: InviteOrganizationParamsSchema,
      body: { content: { 'application/json': { schema: CreateInviteBodySchema } } },
    },
    responses: {
      201: {
        description:
          'The invite, the token and the link. The token is returned only here and only the hash is stored.',
        content: { 'application/json': { schema: createResponse } },
      },
      400: errorResponse('VALIDATION_FAILED: role is not admin or agent, or the label is invalid.'),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks members:write.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      422: errorResponse(
        'LIMIT_INVITES: 20 invites are already pending. PLAN_LIMIT_REACHED: members plus pending invites reached the plan limit (details.limit, details.used).',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/orgs/{orgId}/invites/{id}',
    summary: 'Revoke a pending invite',
    tags: ['invites'],
    request: { params: InviteParamsSchema },
    responses: {
      204: { description: 'The invite was revoked and its link stops working.' },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks members:write.'),
      404: errorResponse(
        'NOT_FOUND: malformed or unknown invite, invite of another organization, or the invite is no longer pending.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
