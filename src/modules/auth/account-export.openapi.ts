import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { ACCOUNT_EXPORT_RATE_LIMIT } from '../../config/account-export.js';
import { AccountExportSchema } from './account-export.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerAccountExportOpenApi = (registry: OpenAPIRegistry): void => {
  const response = registry.register('AccountExport', AccountExportSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/me/export',
    summary: 'Download the data Relaybird holds about the signed-in user',
    description:
      'Profile, live memberships, newest 1000 sessions, recovery code counts, own audit events (newest 5000, without metadata or target) and the count of agent messages per organization. Never includes password, token or code hashes, or message content. Sent as an attachment with Cache-Control no-store.',
    tags: ['auth'],
    responses: {
      200: {
        description: 'The export file.',
        headers: {
          'Content-Disposition': {
            description: 'attachment; filename="relaybird-account-<YYYY-MM-DD>.json"',
            schema: { type: 'string' },
          },
          'Cache-Control': { description: 'no-store', schema: { type: 'string' } },
        },
        content: { 'application/json': { schema: response } },
      },
      401: errorResponse('UNAUTHENTICATED: no valid session cookie.'),
      403: errorResponse('DEMO_READ_ONLY: the demo account is shared.'),
      429: errorResponse(
        `RATE_LIMITED: more than ${String(ACCOUNT_EXPORT_RATE_LIMIT.limit)} exports per hour for this user. Retry-After and details.retryAfterSeconds say when to retry.`,
      ),
    },
  });
};
