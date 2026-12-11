import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { StaffConversationParamsSchema } from './staff-conversation-detail.model.js';
import { StaffTransitionResponseSchema } from './staff-transitions.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const COMMON_ERRORS = {
  401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
  403: errorResponse(
    'FORBIDDEN: the role lacks conversations:handle, or the conversation is assigned to another agent and the caller is not an owner or admin.',
  ),
  404: errorResponse(
    'NOT_FOUND: malformed id, unknown or deleted organization, the user is not a member, or the conversation belongs to another organization.',
  ),
  409: errorResponse('CONVERSATION_CLOSED: the conversation is already closed.'),
  429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
};

interface TransitionDoc {
  path: string;
  summary: string;
  description: string;
  extraErrors?: Record<number, ReturnType<typeof errorResponse>>;
}

const TRANSITIONS: readonly TransitionDoc[] = [
  {
    path: 'claim',
    summary: 'Claim a waiting conversation',
    description:
      'Assigns a waiting conversation to the caller, stores the agent_joined system message and tells the visitor the first name of the agent. An agent may hold 5 assigned conversations per organization. Only waiting conversations can be claimed. Requires conversations:handle (every role).',
    extraErrors: {
      400: errorResponse('INVALID_TRANSITION: the conversation is not waiting.'),
      409: errorResponse(
        'CONVERSATION_ALREADY_ASSIGNED: another agent claimed it first. CONVERSATION_CLOSED: the conversation is closed.',
      ),
      422: errorResponse(
        'LIMIT_ASSIGNED: the caller already holds the maximum; details carry limit and used.',
      ),
    },
  },
  {
    path: 'release',
    summary: 'Release an assigned conversation to the queue',
    description:
      'Moves an assigned conversation back to the queue. Only the assignee or an owner or admin may do it, and it works with handoff disabled. Requires conversations:handle (every role).',
    extraErrors: { 400: errorResponse('INVALID_TRANSITION: the conversation is not assigned.') },
  },
  {
    path: 'return-to-ai',
    summary: 'Return an assigned conversation to the assistant',
    description:
      'Hands an assigned conversation back to the AI assistant. Only the assignee or an owner or admin may do it. Requires conversations:handle (every role).',
    extraErrors: { 400: errorResponse('INVALID_TRANSITION: the conversation is not assigned.') },
  },
  {
    path: 'close',
    summary: 'Close a conversation',
    description:
      'Closes the conversation. Any member may close an AI or waiting conversation; an assigned one only by its assignee or an owner or admin. Requires conversations:handle (every role).',
  },
];

export const registerStaffTransitionsOpenApi = (registry: OpenAPIRegistry): void => {
  const response = registry.register(
    'ConversationTransitionResponse',
    StaffTransitionResponseSchema,
  );
  for (const { path, summary, description, extraErrors } of TRANSITIONS) {
    registry.registerPath({
      method: 'post',
      path: `/api/orgs/{orgId}/conversations/{id}/${path}`,
      summary,
      description,
      tags: ['conversations'],
      request: { params: StaffConversationParamsSchema },
      responses: {
        200: {
          description: 'The conversation after the change.',
          content: { 'application/json': { schema: response } },
        },
        ...COMMON_ERRORS,
        ...extraErrors,
      },
    });
  }
};
