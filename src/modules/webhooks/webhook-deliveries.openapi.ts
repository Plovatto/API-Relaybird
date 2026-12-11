import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  WebhookDeliveriesQuerySchema,
  WebhookDeliveryListResponseSchema,
  WebhookDeliveryParamsSchema,
  WebhookDeliveryResponseSchema,
  WebhookDeliverySchema,
} from './webhook-deliveries.model.js';
import { WebhookParamsSchema } from './webhook-endpoints.model.js';
import {
  errorResponse,
  FORBIDDEN,
  NOT_FOUND_ENDPOINT,
  RATE_LIMITED,
  UNAUTHENTICATED,
} from './webhooks.openapi-errors.js';

const SEND_LIMITED =
  'RATE_LIMITED: more than 30 test events and redeliveries in an hour for this endpoint (details.retryAfterSeconds says when to retry), or more than 300 requests per minute for this user.';

export const registerWebhookDeliveriesOpenApi = (registry: OpenAPIRegistry): void => {
  registry.register('WebhookDelivery', WebhookDeliverySchema);
  const list = registry.register('WebhookDeliveryListResponse', WebhookDeliveryListResponseSchema);
  const single = registry.register('WebhookDeliveryResponse', WebhookDeliveryResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/webhooks/{id}/deliveries',
    summary: 'Delivery log of a webhook endpoint, newest first',
    description:
      'Only deliveries of the last 30 days are listed. Each item carries the HTTP status, duration, attempt, a response excerpt of at most 1 KB and the body as sent, without the signature. Filter with status (pending, succeeded, failed or canceled) and pass nextCursor back as cursor for the next page. Requires webhooks:write (owner and admin).',
    tags: ['webhooks'],
    request: { params: WebhookParamsSchema, query: WebhookDeliveriesQuerySchema },
    responses: {
      200: {
        description: 'A page of deliveries.',
        content: { 'application/json': { schema: list } },
      },
      400: errorResponse('VALIDATION_FAILED: invalid status, limit (1 to 100) or cursor.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ENDPOINT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/webhooks/{id}/deliveries/{deliveryId}/redeliver',
    summary: 'Send a finished delivery again',
    description:
      'Creates a new delivery with the same event id and type and a fresh attempt chain. Only for succeeded, failed or canceled deliveries. Shares the limit of 30 per hour per endpoint with the test event.',
    tags: ['webhooks'],
    request: { params: WebhookDeliveryParamsSchema },
    responses: {
      202: {
        description: 'The new pending delivery.',
        content: { 'application/json': { schema: single } },
      },
      400: errorResponse('INVALID_TRANSITION: the delivery is still pending.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(
        `${NOT_FOUND_ENDPOINT} Also when the delivery id does not belong to this endpoint.`,
      ),
      429: errorResponse(SEND_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/webhooks/{id}/test',
    summary: 'Send a test event to a webhook endpoint',
    description:
      'Delivers one webhook.test event with a single attempt, also to an inactive endpoint, through the same address checks and signing as any delivery. Shares the limit of 30 per hour per endpoint with redelivery.',
    tags: ['webhooks'],
    request: { params: WebhookParamsSchema },
    responses: {
      202: {
        description: 'The new pending delivery.',
        content: { 'application/json': { schema: single } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ENDPOINT),
      429: errorResponse(SEND_LIMITED),
    },
  });
};
