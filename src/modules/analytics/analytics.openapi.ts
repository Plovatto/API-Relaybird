import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  AnalyticsParamsSchema,
  AnalyticsQuerySchema,
  AnalyticsResponseSchema,
} from './analytics.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerAnalyticsOpenApi = (registry: OpenAPIRegistry): void => {
  const response = registry.register('AnalyticsResponse', AnalyticsResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/analytics',
    summary: 'Conversation metrics of the dashboard',
    tags: ['analytics'],
    request: { params: AnalyticsParamsSchema, query: AnalyticsQuerySchema },
    responses: {
      200: {
        description:
          'Metrics of the conversations created in the last 7, 30 or 90 days (default 30), counted in the time zone of the organization. Rates are raw ratios between 0 and 1, null when the denominator is 0; medians are in seconds, null when no conversation qualifies; conversationsByDay has one zero-filled entry per local date from "from" to "to". Requires analytics:read (every role).',
        content: { 'application/json': { schema: response } },
      },
      400: errorResponse('VALIDATION_FAILED: the period is not 7d, 30d or 90d.'),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks analytics:read.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
