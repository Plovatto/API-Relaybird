import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponse } from '../../openapi/error-response.js';
import {
  CreateExportBodySchema,
  ExportParamsSchema,
  ExportResponseSchema,
  ExportsOrganizationParamsSchema,
} from './exports.model.js';

const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
const UNAUTHENTICATED = 'UNAUTHENTICATED: no valid session cookie.';
const FORBIDDEN = 'FORBIDDEN: the role of the member lacks conversations:export.';
const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';

export const registerExportsOpenApi = (registry: OpenAPIRegistry): void => {
  const createBody = registry.register('CreateExportBody', CreateExportBodySchema);
  const exportResponse = registry.register('ExportResponse', ExportResponseSchema);

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/exports/conversations',
    summary: 'Request a CSV export of conversations',
    description:
      'Exports the conversations created from the first day to the last day (inclusive, in the organization time zone), one row per final message with internal notes flagged. The period is at most 90 days and cannot end after today. The file is built by a background job; poll the export until it is ready. At most 5 exports per hour per organization. Requires conversations:export (owner and admin).',
    tags: ['exports'],
    request: {
      params: ExportsOrganizationParamsSchema,
      body: { content: { 'application/json': { schema: createBody } } },
    },
    responses: {
      202: {
        description: 'The export was queued.',
        content: { 'application/json': { schema: exportResponse } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: malformed date, to before from, more than 90 days, or to after today (details.fields).',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(
        'RATE_LIMITED: 5 exports already requested in the last hour (Retry-After and details.retryAfterSeconds), or more than 300 requests per minute for this user.',
      ),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/exports/{id}',
    summary: 'Read the status of an export',
    description:
      'Status is queued, running, ready or failed. A failed export carries errorCode EXPORT_TOO_LARGE or PROCESSING_FAILED. A ready export expires 24 hours after it is ready. Requires conversations:export (owner and admin).',
    tags: ['exports'],
    request: { params: ExportParamsSchema },
    responses: {
      200: {
        description: 'The export.',
        content: { 'application/json': { schema: exportResponse } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(
        `${NOT_FOUND_ORG} Also when the export does not belong to this organization.`,
      ),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/exports/{id}/download',
    summary: 'Download a ready export',
    description:
      'Streams the CSV (UTF-8 with BOM, RFC 4180, CRLF) as an attachment with no-store caching. It needs the session cookie and the permission on every call. Requires conversations:export (owner and admin).',
    tags: ['exports'],
    request: { params: ExportParamsSchema },
    responses: {
      200: {
        description: 'The CSV file.',
        content: { 'text/csv': { schema: { type: 'string' } } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(
        `${NOT_FOUND_ORG} Also when the export is not ready, has expired, or belongs to another organization.`,
      ),
      429: errorResponse(RATE_LIMITED),
    },
  });
};
