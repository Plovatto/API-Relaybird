import { v7 as uuidv7 } from 'uuid';
import type {
  NewCitation,
  NewConversation,
  NewMessage,
  NewUnansweredQuestion,
  NewVisitor,
  NewWidgetSettings,
} from '../../src/database/schema/index.js';

export const buildWidgetSettings = (
  organizationId: string,
  overrides: Partial<NewWidgetSettings> = {},
): NewWidgetSettings => ({
  organizationId,
  publicKey: `pk_live_${uuidv7()}`,
  ...overrides,
});

export const buildVisitor = (
  organizationId: string,
  overrides: Partial<NewVisitor> = {},
): NewVisitor => ({
  id: uuidv7(),
  organizationId,
  tokenHash: `hash-${uuidv7()}`,
  locale: 'en',
  expiresAt: new Date('2026-06-01T12:00:00.000Z'),
  ...overrides,
});

export const buildConversation = (
  organizationId: string,
  visitorId: string,
  overrides: Partial<NewConversation> = {},
): NewConversation => ({
  id: uuidv7(),
  organizationId,
  visitorId,
  status: 'ai',
  locale: 'en',
  ...overrides,
});

export const buildMessage = (
  organizationId: string,
  conversationId: string,
  overrides: Partial<NewMessage> = {},
): NewMessage => ({
  id: uuidv7(),
  organizationId,
  conversationId,
  authorType: 'visitor',
  content: 'How long is delivery?',
  ...overrides,
});

export const buildCitation = (
  organizationId: string,
  messageId: string,
  overrides: Partial<NewCitation> = {},
): NewCitation => ({
  id: uuidv7(),
  organizationId,
  messageId,
  documentTitle: 'Delivery policy',
  ordinal: 1,
  snippet: 'Delivery takes three business days',
  score: 0.82,
  ...overrides,
});

export const buildUnansweredQuestion = (
  organizationId: string,
  messageId: string,
  overrides: Partial<NewUnansweredQuestion> = {},
): NewUnansweredQuestion => ({
  id: uuidv7(),
  organizationId,
  messageId,
  normalizedText: 'how long is delivery',
  ...overrides,
});
