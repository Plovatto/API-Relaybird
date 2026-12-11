import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  BillingOrganizationParamsSchema,
  BillingOverviewResponseSchema,
} from './billing.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerBillingOpenApi = (registry: OpenAPIRegistry): void => {
  const overview = registry.register('BillingOverviewResponse', BillingOverviewResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/billing',
    summary: 'Plan, subscription state and usage of an organization',
    description:
      'Usage levels are ok, warning (80 % or more) or exceeded (100 % or more). AI replies count the current UTC month. Members include pending invites.',
    tags: ['billing'],
    request: { params: BillingOrganizationParamsSchema },
    responses: {
      200: {
        description: 'The billing overview. Requires billing:read (owner and admin).',
        content: { 'application/json': { schema: overview } },
      },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks billing:read.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
