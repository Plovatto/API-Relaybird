import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { AssistantParamsSchema, AssistantSettingsSchema } from './assistant.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
const UNAUTHENTICATED = 'UNAUTHENTICATED: no valid session cookie.';
const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';

export const registerAssistantOpenApi = (registry: OpenAPIRegistry): void => {
  const settings = registry.register('AssistantSettings', AssistantSettingsSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/assistant',
    summary: 'Assistant settings of the organization',
    description:
      'Returns the saved settings, or the defaults when none were saved: the name follows the organization default locale (Assistente for pt, Assistant for en), friendly tone, similarity threshold 0.65, handoff on, and the default welcome and fallback texts in pt and en. Requires assistant:read (owner and admin).',
    tags: ['assistant'],
    request: { params: AssistantParamsSchema },
    responses: {
      200: {
        description: 'The effective assistant settings.',
        content: { 'application/json': { schema: settings } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks assistant:read.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/orgs/{orgId}/assistant',
    summary: 'Save the assistant settings',
    description:
      'Replaces every field. Name 1 to 40 characters; tone friendly, neutral or formal; welcome and fallback texts 1 to 300 characters in pt and en; similarity threshold from 0.50 to 0.90 in steps of 0.01; extra instructions up to 500 characters. A change bumps the knowledge base version, which makes cached answers stale, and records assistant.updated in the audit log with the names of the changed fields. Requires assistant:write (owner and admin).',
    tags: ['assistant'],
    request: {
      params: AssistantParamsSchema,
      body: { content: { 'application/json': { schema: settings } } },
    },
    responses: {
      200: {
        description: 'The saved assistant settings.',
        content: { 'application/json': { schema: settings } },
      },
      400: errorResponse('VALIDATION_FAILED: a field is missing, out of range or off the step.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks assistant:write.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });
};
