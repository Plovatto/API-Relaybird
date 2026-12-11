import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT_TYPE } from '../../../src/config/webhooks.js';
import { buildOpenApiDocument } from '../../../src/openapi/openapi.js';
import { emitWebhookEvent, type WebhookEventsPort } from '../../../src/modules/webhooks/index.js';
import {
  WEBHOOK_EVENT_DATA_SCHEMAS,
  WEBHOOK_EVENT_SCHEMAS,
} from '../../../src/modules/webhooks/webhook-events.js';

const NOW = '2026-06-01T10:00:00.000Z';

const SAMPLES = {
  'conversation.created': {
    conversationId: uuidv7(),
    visitorId: uuidv7(),
    locale: 'en',
    pageUrl: null,
    createdAt: NOW,
  },
  'conversation.handoff_requested': {
    conversationId: uuidv7(),
    reason: 'visitor_request',
    locale: 'pt',
    pageUrl: 'https://shop.example/help',
    handoffAt: NOW,
    inboxUrl: 'https://app.relaybird.test/en/app/inbox?c=1',
  },
  'conversation.assigned': {
    conversationId: uuidv7(),
    assignee: { membershipId: uuidv7(), displayName: 'Ana' },
    assignedAt: NOW,
    inboxUrl: 'https://app.relaybird.test/en/app/inbox?c=1',
  },
  'conversation.closed': { conversationId: uuidv7(), closedBy: 'system', closedAt: NOW },
  'message.created': {
    conversationId: uuidv7(),
    messageId: uuidv7(),
    content: 'Hello',
    createdAt: NOW,
  },
  'contact.captured': {
    conversationId: uuidv7(),
    visitorId: uuidv7(),
    name: null,
    email: 'visitor@example.com',
    consentAt: NOW,
  },
  'document.ready': {
    documentId: uuidv7(),
    title: 'Delivery policy',
    sourceType: 'pdf',
    chunkCount: 4,
  },
  'document.failed': {
    documentId: uuidv7(),
    title: 'Delivery policy',
    sourceType: 'url',
    errorCode: 'URL_UNREACHABLE',
  },
} as const;

describe('webhook event schemas', () => {
  it('every subscribable event has a schema that accepts its sample', () => {
    expect(Object.keys(WEBHOOK_EVENT_SCHEMAS).sort()).toEqual([...WEBHOOK_EVENT_TYPES].sort());
    for (const type of WEBHOOK_EVENT_TYPES) {
      expect(WEBHOOK_EVENT_SCHEMAS[type].safeParse(SAMPLES[type]).success).toBe(true);
    }
  });

  it('RN-17 no event schema accepts an isInternalNote or note field', () => {
    const schemas = Object.values(WEBHOOK_EVENT_DATA_SCHEMAS);
    expect(schemas).toHaveLength(WEBHOOK_EVENT_TYPES.length + 1);
    for (const type of WEBHOOK_EVENT_TYPES) {
      const schema = WEBHOOK_EVENT_SCHEMAS[type];
      expect(schema.safeParse({ ...SAMPLES[type], isInternalNote: true }).success).toBe(false);
      expect(schema.safeParse({ ...SAMPLES[type], note: 'staff only' }).success).toBe(false);
    }
    const testSchema = WEBHOOK_EVENT_DATA_SCHEMAS[WEBHOOK_TEST_EVENT_TYPE];
    expect(testSchema.safeParse({ endpointId: uuidv7(), message: 'hi', note: 'x' }).success).toBe(
      false,
    );
  });

  it('webhook.test is not a subscribable event type', () => {
    expect(WEBHOOK_EVENT_TYPES).not.toContain(WEBHOOK_TEST_EVENT_TYPE);
  });

  it('emitWebhookEvent hands the port a builder that validates strictly', async () => {
    const captured: (() => unknown)[] = [];
    const port: WebhookEventsPort = {
      emit: (_organizationId, _type, buildData) => {
        captured.push(buildData);
        return Promise.resolve();
      },
    };

    const withNote = { ...SAMPLES['conversation.closed'], note: 'staff only' };
    await emitWebhookEvent(
      port,
      uuidv7(),
      'conversation.closed',
      () => SAMPLES['conversation.closed'],
    );
    await emitWebhookEvent(port, uuidv7(), 'conversation.closed', () => withNote);

    await expect(Promise.resolve(captured[0]?.())).resolves.toEqual(SAMPLES['conversation.closed']);
    await expect(Promise.resolve().then(() => captured[1]?.())).rejects.toThrow();
  });
});

describe('webhook event OpenAPI', () => {
  it('the OpenAPI document lists the nine webhook payloads', () => {
    const document = buildOpenApiDocument() as { webhooks?: Record<string, unknown> };

    expect(Object.keys(document.webhooks ?? {}).sort()).toEqual(
      [...WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT_TYPE].sort(),
    );
    expect(document.webhooks?.['conversation.closed']).toMatchObject({ post: {} });
  });
});
