import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  StaffConversationDetailResponseSchema,
  StaffConversationMessagesQuerySchema,
  StaffConversationMessagesResponseSchema,
  StaffConversationParamsSchema,
} from './staff-conversation-detail.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const NOT_FOUND =
  'NOT_FOUND: malformed id, unknown or deleted organization, the user is not a member, or the conversation belongs to another organization.';

const COMMON_ERRORS = {
  401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
  403: errorResponse('FORBIDDEN: the role of the member lacks conversations:read.'),
  404: errorResponse(NOT_FOUND),
  429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
};

export const registerStaffConversationDetailOpenApi = (registry: OpenAPIRegistry): void => {
  const detail = registry.register(
    'ConversationDetailResponse',
    StaffConversationDetailResponseSchema,
  );
  const older = registry.register(
    'ConversationMessagesResponse',
    StaffConversationMessagesResponseSchema,
  );

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/conversations/{id}',
    summary: 'One conversation with its latest messages',
    description:
      'The conversation, the visitor block and the latest 100 final messages in ascending order, internal notes and citations included. olderCursor is null when the whole history was returned. In a demo organization the visitor email is masked. Requires conversations:read (every role).',
    tags: ['conversations'],
    request: { params: StaffConversationParamsSchema },
    responses: {
      200: {
        description: 'The conversation detail.',
        content: { 'application/json': { schema: detail } },
      },
      ...COMMON_ERRORS,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/conversations/{id}/messages',
    summary: 'Older messages of a conversation',
    description:
      'Pass olderCursor back as cursor to read the page before the messages already loaded. Each page is in ascending order. Requires conversations:read (every role).',
    tags: ['conversations'],
    request: {
      params: StaffConversationParamsSchema,
      query: StaffConversationMessagesQuerySchema,
    },
    responses: {
      200: {
        description: 'A page of older messages.',
        content: { 'application/json': { schema: older } },
      },
      400: errorResponse('VALIDATION_FAILED: invalid limit (1 to 100) or cursor.'),
      ...COMMON_ERRORS,
    },
  });
};
