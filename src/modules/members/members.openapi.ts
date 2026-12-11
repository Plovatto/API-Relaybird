import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  MemberListResponseSchema,
  MemberParamsSchema,
  MemberSchema,
  MembersOrganizationParamsSchema,
  OwnMembershipSchema,
  UpdateMemberRoleBodySchema,
  UpdateOwnDisplayNameBodySchema,
} from './members.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
const NOT_FOUND_MEMBER = `${NOT_FOUND_ORG} Also when the member id does not belong to this organization.`;
const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';

export const registerMembersOpenApi = (registry: OpenAPIRegistry): void => {
  const member = registry.register('Member', MemberSchema);
  const list = registry.register('MemberListResponse', MemberListResponseSchema);
  const body = registry.register('UpdateMemberRoleBody', UpdateMemberRoleBodySchema);
  const ownBody = registry.register('UpdateOwnDisplayNameBody', UpdateOwnDisplayNameBodySchema);
  const own = registry.register('OwnMembership', OwnMembershipSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/members',
    summary: 'Members of an organization',
    tags: ['members'],
    request: { params: MembersOrganizationParamsSchema },
    responses: {
      200: {
        description: 'The members, oldest first. Requires members:read (owner and admin).',
        content: { 'application/json': { schema: list } },
      },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks members:read.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/orgs/{orgId}/members/me',
    summary: 'Set the display name of the caller in this organization',
    description:
      'Open to every role. displayName is 1 to 40 characters after trimming; null goes back to the account name. Refused in a demo organization.',
    tags: ['members'],
    request: {
      params: MembersOrganizationParamsSchema,
      body: { content: { 'application/json': { schema: ownBody } } },
    },
    responses: {
      200: {
        description: 'The membership with its effective display name.',
        content: { 'application/json': { schema: own } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: displayName is empty, longer than 40 characters or not a string or null.',
      ),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('DEMO_READ_ONLY: the organization is a demo organization.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/orgs/{orgId}/members/{memberId}',
    summary: 'Change the role of a member to admin or agent',
    description:
      'The owner can change admins and agents; an admin can change agents only. Nobody can change the owner or the own role. Records member.role_changed.',
    tags: ['members'],
    request: {
      params: MemberParamsSchema,
      body: { content: { 'application/json': { schema: body } } },
    },
    responses: {
      200: {
        description: 'The member with the new role.',
        content: { 'application/json': { schema: member } },
      },
      400: errorResponse('VALIDATION_FAILED: the role is not admin or agent.'),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse(
        'FORBIDDEN: lacks members:write, the target is the actor or an admin handled by an admin; OWNER_REQUIRED: the target is the owner.',
      ),
      404: errorResponse(NOT_FOUND_MEMBER),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/orgs/{orgId}/members/{memberId}',
    summary: 'Remove a member from the organization',
    description:
      'Same rules as the role change. The removed user loses access to the organization at once. Records member.removed.',
    tags: ['members'],
    request: { params: MemberParamsSchema },
    responses: {
      204: { description: 'The member was removed.' },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse(
        'FORBIDDEN: lacks members:write, the target is the actor or an admin handled by an admin; OWNER_REQUIRED: the target is the owner.',
      ),
      404: errorResponse(NOT_FOUND_MEMBER),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/members/me/leave',
    summary: 'Leave the organization',
    description: 'Open to every role except the owner. Records member.left.',
    tags: ['members'],
    request: { params: MembersOrganizationParamsSchema },
    responses: {
      204: { description: 'The user left the organization.' },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('OWNER_REQUIRED: the owner must transfer ownership first.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });
};
