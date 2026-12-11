import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { WEBHOOK_SIGNATURE } from '../../config/webhooks.js';
import { z } from '../../lib/zod.js';
import { WEBHOOK_EVENT_DATA_SCHEMAS } from './webhook-events.js';

type EventName = keyof typeof WEBHOOK_EVENT_DATA_SCHEMAS;

const DESCRIPTIONS = {
  'conversation.created': 'A visitor started a new conversation.',
  'conversation.handoff_requested':
    'A visitor conversation moved from the assistant to the human queue.',
  'conversation.assigned': 'A team member claimed a conversation from the queue.',
  'conversation.closed': 'A conversation was closed by the visitor, a team member or the system.',
  'message.created':
    'A visitor sent a message. Replies, internal notes and system messages are never sent.',
  'contact.captured': 'A visitor left a name and email with consent while waiting for a person.',
  'document.ready': 'A document finished processing and is available to the assistant.',
  'document.failed': 'A document could not be processed.',
  'webhook.test':
    'Sent only by the send test event action of an endpoint. It cannot be subscribed to.',
} as const satisfies Record<EventName, string>;

const DeliveryHeadersSchema = z.object({
  [WEBHOOK_SIGNATURE.headers.signature]: z
    .string()
    .describe(
      't=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>" keyed with the endpoint secret>',
    ),
  [WEBHOOK_SIGNATURE.headers.eventId]: z
    .string()
    .describe('Stable across retries and redeliveries.'),
  [WEBHOOK_SIGNATURE.headers.eventType]: z.string(),
});

export const registerWebhookEventsOpenApi = (registry: OpenAPIRegistry): void => {
  const types = Object.keys(WEBHOOK_EVENT_DATA_SCHEMAS) as EventName[];
  for (const type of types) {
    const envelope = z.object({
      id: z.string().describe('Event id, shared by every endpoint, retry and redelivery.'),
      type: z.literal(type),
      createdAt: z.iso.datetime(),
      organizationId: z.uuid(),
      data: WEBHOOK_EVENT_DATA_SCHEMAS[type],
    });
    registry.registerWebhook({
      method: 'post',
      path: type,
      summary: type,
      description: DESCRIPTIONS[type],
      tags: ['webhooks'],
      request: {
        headers: DeliveryHeadersSchema,
        body: {
          content: {
            'application/json': {
              schema: registry.register(`WebhookEvent_${type.replace('.', '_')}`, envelope),
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Any 2xx status acknowledges the delivery. Other statuses are retried.',
        },
      },
    });
  }
};
