import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { StaffConversationParamsSchema } from './staff-conversation-detail.model.js';
import { StaffMessageBodySchema, StaffMessageResponseSchema } from './staff-messages.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerStaffMessagesOpenApi = (registry: OpenAPIRegistry): void => {
  const response = registry.register('StaffMessageResponse', StaffMessageResponseSchema);
  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/conversations/{id}/messages',
    summary: 'Reply to a conversation or add an internal note',
    description:
      'A reply is allowed only on a conversation assigned to the caller and reaches the visitor with the first name of the agent. An internal note is allowed on any open conversation, is visible to staff only and never reaches the visitor or the assistant. The same clientId sent twice stores one message. At most 60 messages per minute per user, shared with the socket event. Requires conversations:handle (every role).',
    tags: ['conversations'],
    request: {
      params: StaffConversationParamsSchema,
      body: { content: { 'application/json': { schema: StaffMessageBodySchema } } },
    },
    responses: {
      201: {
        description: 'The stored message.',
        content: { 'application/json': { schema: response } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: empty or longer than 4,000 characters, or a clientId used by another message.',
      ),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse(
        'FORBIDDEN: a reply to a conversation not assigned to the caller, or the role lacks conversations:handle.',
      ),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, the user is not a member, or the conversation belongs to another organization.',
      ),
      409: errorResponse('CONVERSATION_CLOSED: the conversation is closed.'),
      429: errorResponse('RATE_LIMITED: more than 60 messages per minute for this user.'),
    },
  });
};
