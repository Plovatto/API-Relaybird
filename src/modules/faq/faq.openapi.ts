import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  CreateFaqEntryBodySchema,
  FaqEntryParamsSchema,
  FaqEntrySchema,
  FaqListQuerySchema,
  FaqListResponseSchema,
  FaqOrganizationParamsSchema,
  UpdateFaqEntryBodySchema,
} from './faq.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
const NOT_FOUND_ENTRY = `${NOT_FOUND_ORG} Also when the pair id is malformed or does not belong to this organization.`;
const UNAUTHENTICATED = 'UNAUTHENTICATED: no valid session cookie.';
const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';
const FORBIDDEN_WRITE = 'FORBIDDEN: the role of the member lacks documents:write.';

export const registerFaqOpenApi = (registry: OpenAPIRegistry): void => {
  const entry = registry.register('FaqEntry', FaqEntrySchema);
  const list = registry.register('FaqListResponse', FaqListResponseSchema);
  const createBody = registry.register('CreateFaqEntryBody', CreateFaqEntryBodySchema);
  const updateBody = registry.register('UpdateFaqEntryBody', UpdateFaqEntryBodySchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/faq',
    summary: 'Manual FAQ pairs in position order',
    description:
      'Pass nextCursor back as cursor for the next page. Requires documents:read (owner, admin and agent).',
    tags: ['faq'],
    request: { params: FaqOrganizationParamsSchema, query: FaqListQuerySchema },
    responses: {
      200: {
        description: 'A page of question and answer pairs.',
        content: { 'application/json': { schema: list } },
      },
      400: errorResponse('VALIDATION_FAILED: invalid limit (1 to 100) or cursor.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:read.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/faq',
    summary: 'Add a manual FAQ pair',
    description:
      'Question 1 to 300 characters and answer 1 to 3,000 characters. The first pair creates the organization FAQ document (counted against the document limit); every change queues a new ingestion run and each pair becomes one searchable chunk after processing. Requires documents:write (owner and admin).',
    tags: ['faq'],
    request: {
      params: FaqOrganizationParamsSchema,
      body: { content: { 'application/json': { schema: createBody } } },
    },
    responses: {
      201: {
        description: 'The created pair.',
        content: { 'application/json': { schema: entry } },
      },
      400: errorResponse('VALIDATION_FAILED: empty or oversized question or answer.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN_WRITE),
      404: errorResponse(NOT_FOUND_ORG),
      422: errorResponse(
        'PLAN_LIMIT_REACHED: 1,000 pairs already exist (details.resource is faqEntries), or the first pair would pass the plan document or chunk limit (details.resource, limit, used).',
      ),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/orgs/{orgId}/faq/{id}',
    summary: 'Edit a manual FAQ pair',
    description:
      'At least one of question and answer. Queues a new ingestion run; only the edited pair is embedded again. Requires documents:write (owner and admin).',
    tags: ['faq'],
    request: {
      params: FaqEntryParamsSchema,
      body: { content: { 'application/json': { schema: updateBody } } },
    },
    responses: {
      200: {
        description: 'The updated pair.',
        content: { 'application/json': { schema: entry } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: empty or oversized question or answer, or an empty body.',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN_WRITE),
      404: errorResponse(NOT_FOUND_ENTRY),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/orgs/{orgId}/faq/{id}',
    summary: 'Delete a manual FAQ pair',
    description:
      'The chunk of the pair leaves search at once and the knowledge base version is bumped. Deleting the last pair keeps the FAQ document with no chunks. Requires documents:write (owner and admin).',
    tags: ['faq'],
    request: { params: FaqEntryParamsSchema },
    responses: {
      204: { description: 'The pair was deleted.' },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN_WRITE),
      404: errorResponse(NOT_FOUND_ENTRY),
      429: errorResponse(RATE_LIMITED),
    },
  });
};
