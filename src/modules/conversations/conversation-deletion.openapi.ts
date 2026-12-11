import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { StaffConversationParamsSchema } from './staff-conversation-detail.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerConversationDeletionOpenApi = (registry: OpenAPIRegistry): void => {
  registry.registerPath({
    method: 'delete',
    path: '/api/orgs/{orgId}/conversations/{id}',
    summary: 'Delete a closed conversation',
    description:
      'Permanently deletes a closed conversation with its messages, citations and unanswered questions, and the visitor too when it has no other conversation. Records a conversation.deleted audit event with the message count and no content, and sends conversation:deleted to the staff room after the commit. Requires conversations:delete (owner and admin).',
    tags: ['conversations'],
    request: { params: StaffConversationParamsSchema },
    responses: {
      204: { description: 'The conversation was deleted.' },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse(
        'FORBIDDEN: the role lacks conversations:delete. DEMO_READ_ONLY: the organization is the demo.',
      ),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, the user is not a member, or the conversation is unknown, already deleted or belongs to another organization.',
      ),
      409: errorResponse(
        'CONVERSATION_NOT_CLOSED: the conversation is still ai, waiting or assigned.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
