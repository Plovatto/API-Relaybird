import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { AuditListResponseSchema, AuditParamsSchema, AuditQuerySchema } from './audit.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerAuditOpenApi = (registry: OpenAPIRegistry): void => {
  const listResponse = registry.register('AuditListResponse', AuditListResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/audit',
    summary: 'Audit log of an organization, newest first',
    tags: ['audit'],
    request: { params: AuditParamsSchema, query: AuditQuerySchema },
    responses: {
      200: {
        description:
          'A page of audit events with actor name and full IP. Requires the audit:read permission (owner and admin). Pass nextCursor back as cursor for the next page.',
        content: { 'application/json': { schema: listResponse } },
      },
      400: errorResponse('VALIDATION_FAILED: invalid type, date, limit (1 to 100) or cursor.'),
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('FORBIDDEN: the role of the member lacks audit:read.'),
      404: errorResponse(
        'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.',
      ),
      429: errorResponse('RATE_LIMITED: more than 300 requests per minute for this user.'),
    },
  });
};
