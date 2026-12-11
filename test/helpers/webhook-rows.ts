import { v7 as uuidv7 } from 'uuid';
import type {
  NewStripeEvent,
  NewWebhookDelivery,
  NewWebhookEndpoint,
} from '../../src/database/schema/index.js';

export const buildWebhookEndpoint = (
  organizationId: string,
  overrides: Partial<NewWebhookEndpoint> = {},
): NewWebhookEndpoint => ({
  id: uuidv7(),
  organizationId,
  url: 'https://example.com/hooks',
  events: ['conversation.created'],
  secretEncrypted: 'v1.iv.tag.ciphertext',
  ...overrides,
});

export const buildWebhookDelivery = (
  organizationId: string,
  endpointId: string,
  overrides: Partial<NewWebhookDelivery> = {},
): NewWebhookDelivery => ({
  id: uuidv7(),
  organizationId,
  endpointId,
  eventId: `evt_${uuidv7().replaceAll('-', '')}`,
  eventType: 'conversation.created',
  eventCreatedAt: new Date('2026-05-01T12:00:00.000Z'),
  payload: { conversationId: uuidv7() },
  maxAttempts: 7,
  ...overrides,
});

export const buildStripeEvent = (overrides: Partial<NewStripeEvent> = {}): NewStripeEvent => ({
  id: `evt_${uuidv7().replaceAll('-', '')}`,
  type: 'customer.subscription.updated',
  ...overrides,
});
