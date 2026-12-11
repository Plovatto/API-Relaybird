import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { METRICS_PATH } from '../../config/metrics.js';
import { MetricsResponseSchema } from './metrics.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerMetricsOpenApi = (registry: OpenAPIRegistry): void => {
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    description: 'The operator METRICS_TOKEN. Never a session or visitor token.',
  });
  const response = registry.register('MetricsResponse', MetricsResponseSchema);

  registry.registerPath({
    method: 'get',
    path: METRICS_PATH,
    summary: 'Operational counters of the service',
    description:
      'Jobs, platform AI usage, HTTP counters since start, open sockets and the last retention run. The database part is cached for 15 seconds. Carries no organization, user or URL data.',
    tags: ['internal'],
    security: [{ bearerAuth: [] }],
    responses: {
      200: {
        description: 'The current counters.',
        content: { 'application/json': { schema: response } },
      },
      401: errorResponse('UNAUTHENTICATED: the METRICS_TOKEN is missing or wrong.'),
      429: errorResponse('RATE_LIMITED: more than 20 calls in a minute from one address.'),
    },
  });
};
