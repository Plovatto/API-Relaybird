import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  InboxCountsSchema,
  StaffConversationsParamsSchema,
  StaffConversationsQuerySchema,
  StaffConversationsResponseSchema,
} from './staff-conversations.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerStaffConversationsOpenApi = (registry: OpenAPIRegistry): void => {
  const listResponse = registry.register(
    'StaffConversationsResponse',
    StaffConversationsResponseSchema,
  );
  const countsResponse = registry.register('InboxCounts', InboxCountsSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/conversations',
    summary: 'Inbox of an organization, one tab at a time',
    tags: ['conversations'],
    request: { params: StaffConversationsParamsSchema, query: StaffConversationsQuerySchema },
    responses: {
      200: {
        description:
          'A page of conversation summaries. The queue lists waiting conversations oldest handoff first, mine the conversations assigned to the caller, all every open conversation and closed the closed ones, each by most recent activity. Requires conversations:read (every role). With q (2 to 100 characters after trimming) only conversations whose visitor name, visitor email or final message text (internal notes included, system messages excluded) contains the text stay, case-insensitively; percent, underscore and backslash match literally and accents are not folded. Pass nextCursor back as cursor for the next page.',
        content: { 'application/json': { schema: listResponse } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: invalid tab, q (shorter than 2 or longer than 100 characters), limit (1 to 100) or cursor.',
      ),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks conversations:read.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/conversations/counts',
    summary: 'Number of conversations in each inbox tab',
    tags: ['conversations'],
    request: { params: StaffConversationsParamsSchema },
    responses: {
      200: {
        description:
          'The size of the queue, mine, all and closed tabs. Requires conversations:read (every role).',
        content: { 'application/json': { schema: countsResponse } },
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
