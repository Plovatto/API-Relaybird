import { ASSISTANT_DEFAULTS } from '../../src/config/assistant.js';
import type {
  NewAnswerCacheRow,
  NewAssistantSettings,
  NewUsageCounter,
} from '../../src/database/schema/index.js';

export const buildAssistantSettings = (
  organizationId: string,
  overrides: Partial<NewAssistantSettings> = {},
): NewAssistantSettings => ({
  organizationId,
  name: ASSISTANT_DEFAULTS.names.en,
  tone: ASSISTANT_DEFAULTS.tone,
  welcome: ASSISTANT_DEFAULTS.welcome,
  fallback: ASSISTANT_DEFAULTS.fallback,
  similarityThreshold: ASSISTANT_DEFAULTS.similarityThreshold,
  handoffEnabled: ASSISTANT_DEFAULTS.handoffEnabled,
  ...overrides,
});

export const buildAnswerCacheRow = (
  organizationId: string,
  overrides: Partial<NewAnswerCacheRow> = {},
): NewAnswerCacheRow => ({
  organizationId,
  questionHash: 'hash-1',
  kbVersion: 1,
  answer: 'Delivery takes three business days [1]',
  citations: [],
  expiresAt: new Date('2026-05-02T12:00:00.000Z'),
  ...overrides,
});

export const buildUsageCounter = (
  organizationId: string,
  overrides: Partial<NewUsageCounter> = {},
): NewUsageCounter => ({
  organizationId,
  period: '2026-05',
  ...overrides,
});
