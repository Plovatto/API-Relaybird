import { WEBHOOK_TEST_EVENT_TYPE } from '../../config/webhooks.js';
import {
  DOCUMENT_ERROR_CODES,
  DOCUMENT_SOURCE_TYPES,
  HANDOFF_REASONS,
  CONVERSATION_CLOSERS,
  LOCALES,
  type WebhookEventType,
} from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';
import type { WebhookEventsPort } from './webhook-dispatch.js';

const instant = z.iso.datetime();

export const WEBHOOK_EVENT_SCHEMAS = {
  'conversation.created': z.strictObject({
    conversationId: z.uuid(),
    visitorId: z.uuid(),
    locale: z.enum(LOCALES),
    pageUrl: z.string().nullable(),
    createdAt: instant,
  }),
  'conversation.handoff_requested': z.strictObject({
    conversationId: z.uuid(),
    reason: z.enum(HANDOFF_REASONS),
    locale: z.enum(LOCALES),
    pageUrl: z.string().nullable(),
    handoffAt: instant,
    inboxUrl: z.string(),
  }),
  'conversation.assigned': z.strictObject({
    conversationId: z.uuid(),
    assignee: z.strictObject({ membershipId: z.uuid(), displayName: z.string() }),
    assignedAt: instant,
    inboxUrl: z.string(),
  }),
  'conversation.closed': z.strictObject({
    conversationId: z.uuid(),
    closedBy: z.enum(CONVERSATION_CLOSERS),
    closedAt: instant,
  }),
  'message.created': z.strictObject({
    conversationId: z.uuid(),
    messageId: z.uuid(),
    content: z.string(),
    createdAt: instant,
  }),
  'contact.captured': z.strictObject({
    conversationId: z.uuid(),
    visitorId: z.uuid(),
    name: z.string().nullable(),
    email: z.string(),
    consentAt: instant,
  }),
  'document.ready': z.strictObject({
    documentId: z.uuid(),
    title: z.string(),
    sourceType: z.enum(DOCUMENT_SOURCE_TYPES),
    chunkCount: z.number().int().nonnegative(),
  }),
  'document.failed': z.strictObject({
    documentId: z.uuid(),
    title: z.string(),
    sourceType: z.enum(DOCUMENT_SOURCE_TYPES),
    errorCode: z.enum(DOCUMENT_ERROR_CODES),
  }),
} as const satisfies Record<WebhookEventType, z.ZodType>;

export const WebhookTestEventSchema = z.strictObject({
  endpointId: z.uuid(),
  message: z.string(),
});

export const WEBHOOK_EVENT_DATA_SCHEMAS = {
  ...WEBHOOK_EVENT_SCHEMAS,
  [WEBHOOK_TEST_EVENT_TYPE]: WebhookTestEventSchema,
} as const;

type EventInput<T extends WebhookEventType> = z.input<(typeof WEBHOOK_EVENT_SCHEMAS)[T]>;

export const emitWebhookEvent = <T extends WebhookEventType>(
  port: WebhookEventsPort,
  organizationId: string,
  type: T,
  build: () => EventInput<T> | Promise<EventInput<T>>,
): Promise<void> =>
  port.emit(organizationId, type, async () => ({
    ...WEBHOOK_EVENT_SCHEMAS[type].parse(await build()),
  }));
