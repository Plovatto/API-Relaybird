import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  CreateWebhookBodySchema,
  CreateWebhookResponseSchema,
  RotateWebhookSecretResponseSchema,
  UpdateWebhookBodySchema,
  WebhookEndpointListResponseSchema,
  WebhookEndpointSchema,
  WebhookOrganizationParamsSchema,
  WebhookParamsSchema,
} from './webhook-endpoints.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
const NOT_FOUND_ENDPOINT = `${NOT_FOUND_ORG} Also when the endpoint id does not belong to this organization.`;
const FORBIDDEN =
  'FORBIDDEN: the role of the member lacks webhooks:write. DEMO_READ_ONLY: the organization is the read-only demo.';
const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';
const UNAUTHENTICATED = 'UNAUTHENTICATED: no valid session cookie.';
const URL_BLOCKED =
  'URL_BLOCKED: details.reason is invalid (not a URL, a fragment or over 2,048 characters), scheme (https is required, except http or https to localhost, 127.0.0.1 or [::1] when the server enables WEBHOOK_ALLOW_LOOPBACK, never in production), port (443 is required), credentials, private_address (a private, loopback, link-local, reserved or metadata address) or unresolvable.';

export const registerWebhookEndpointsOpenApi = (registry: OpenAPIRegistry): void => {
  const endpoint = registry.register('WebhookEndpoint', WebhookEndpointSchema);
  const list = registry.register('WebhookEndpointListResponse', WebhookEndpointListResponseSchema);
  const createBody = registry.register('CreateWebhookBody', CreateWebhookBodySchema);
  const created = registry.register('CreateWebhookResponse', CreateWebhookResponseSchema);
  const updateBody = registry.register('UpdateWebhookBody', UpdateWebhookBodySchema);
  const rotated = registry.register(
    'RotateWebhookSecretResponse',
    RotateWebhookSecretResponseSchema,
  );

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/webhooks',
    summary: 'Webhook endpoints of an organization',
    description:
      'At most five endpoints, oldest first, each with the status and time of its latest delivery. The secret is never returned. Requires webhooks:write (owner and admin).',
    tags: ['webhooks'],
    request: { params: WebhookOrganizationParamsSchema },
    responses: {
      200: { description: 'The endpoints.', content: { 'application/json': { schema: list } } },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/webhooks',
    summary: 'Register a webhook endpoint',
    description:
      'The address is checked before anything is stored and the secret is returned only in this response. The events are a non-empty list of conversation.created, conversation.handoff_requested, conversation.assigned, conversation.closed, message.created, contact.captured, document.ready and document.failed. Runs under the organization lock so parallel requests never pass the plan limit. Records webhook.created.',
    tags: ['webhooks'],
    request: {
      params: WebhookOrganizationParamsSchema,
      body: { content: { 'application/json': { schema: createBody } } },
    },
    responses: {
      201: {
        description: 'The endpoint and its secret, shown once.',
        content: { 'application/json': { schema: created } },
      },
      400: errorResponse(
        `VALIDATION_FAILED: missing or oversized url, empty or unknown event list, or an invalid description. ${URL_BLOCKED}`,
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ORG),
      422: errorResponse(
        'PLAN_LIMIT_REACHED: the endpoint count, active or not, is at the plan limit (details.resource is webhookEndpoints, with limit and used).',
      ),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/webhooks/{id}',
    summary: 'A webhook endpoint',
    tags: ['webhooks'],
    request: { params: WebhookParamsSchema },
    responses: {
      200: { description: 'The endpoint.', content: { 'application/json': { schema: endpoint } } },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ENDPOINT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/orgs/{orgId}/webhooks/{id}',
    summary: 'Change a webhook endpoint',
    description:
      'A new address runs the checks again. isActive true clears the disabled reason and the failing-since time; a manual disable leaves the reason empty. Records webhook.updated with the changed field names only.',
    tags: ['webhooks'],
    request: {
      params: WebhookParamsSchema,
      body: { content: { 'application/json': { schema: updateBody } } },
    },
    responses: {
      200: {
        description: 'The updated endpoint.',
        content: { 'application/json': { schema: endpoint } },
      },
      400: errorResponse(
        `VALIDATION_FAILED: oversized url, empty or unknown event list, or an invalid description. ${URL_BLOCKED}`,
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ENDPOINT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/orgs/{orgId}/webhooks/{id}',
    summary: 'Remove a webhook endpoint',
    description: 'Its deliveries are removed with it. Records webhook.deleted.',
    tags: ['webhooks'],
    request: { params: WebhookParamsSchema },
    responses: {
      204: { description: 'The endpoint was removed.' },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ENDPOINT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/webhooks/{id}/rotate-secret',
    summary: 'Rotate the secret of a webhook endpoint',
    description:
      'The new secret is returned once and signs from the next delivery on; the old one stops signing at once. Records webhook.secret_rotated.',
    tags: ['webhooks'],
    request: { params: WebhookParamsSchema },
    responses: {
      200: {
        description: 'The new secret, shown once.',
        content: { 'application/json': { schema: rotated } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ENDPOINT),
      429: errorResponse(RATE_LIMITED),
    },
  });
};
