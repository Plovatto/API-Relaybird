import { isDeepStrictEqual } from 'node:util';
import {
  ANSWER_OUTCOMES,
  ASSISTANT_DEFAULTS,
  ASSISTANT_SETTINGS_LIMITS,
  ASSISTANT_TONES,
  PLAYGROUND_LIMITS,
} from '../../config/assistant.js';
import type { AssistantSettings as AssistantSettingsRow } from '../../database/schema/index.js';
import type { Locale } from '../../lib/app-error.js';
import { z } from '../../lib/zod.js';

const STEP_TOLERANCE = 1e-9;

const isOnThresholdStep = (value: number): boolean => {
  const steps = value / ASSISTANT_SETTINGS_LIMITS.thresholdStep;
  return Math.abs(steps - Math.round(steps)) < STEP_TOLERANCE;
};

const MessageSchema = z.string().trim().min(1).max(ASSISTANT_SETTINGS_LIMITS.messageMaxLength);

const LocalizedMessageSchema = z.object({ pt: MessageSchema, en: MessageSchema });

export const AssistantParamsSchema = z.object({ orgId: z.uuid() });

export const AssistantSettingsSchema = z.object({
  name: z.string().trim().min(1).max(ASSISTANT_SETTINGS_LIMITS.nameMaxLength),
  tone: z.enum(ASSISTANT_TONES),
  welcome: LocalizedMessageSchema,
  fallback: LocalizedMessageSchema,
  similarityThreshold: z
    .number()
    .min(ASSISTANT_SETTINGS_LIMITS.thresholdMin)
    .max(ASSISTANT_SETTINGS_LIMITS.thresholdMax)
    .refine(isOnThresholdStep, {
      error: `must be a multiple of ${String(ASSISTANT_SETTINGS_LIMITS.thresholdStep)}`,
    }),
  handoffEnabled: z.boolean(),
  extraInstructions: z.string().trim().max(ASSISTANT_SETTINGS_LIMITS.extraInstructionsMaxLength),
});

const PlaygroundHistoryMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(PLAYGROUND_LIMITS.historyContentMaxLength),
});

export const PlaygroundBodySchema = z.object({
  question: z.string().trim().min(1).max(PLAYGROUND_LIMITS.questionMaxLength),
  locale: z.enum(['pt', 'en']),
  history: z
    .array(PlaygroundHistoryMessageSchema)
    .max(PLAYGROUND_LIMITS.historyMaxItems)
    .default([]),
});

const PlaygroundChunkSchema = z.object({
  ordinal: z.number().int().min(1),
  chunkId: z.uuid(),
  documentId: z.uuid(),
  documentTitle: z.string(),
  sourceUrl: z.string().nullable(),
  content: z.string(),
  score: z.number(),
  passedThreshold: z.boolean(),
});

const PlaygroundCitationSchema = z.object({
  ordinal: z.number().int().min(1),
  chunkId: z.uuid(),
  documentId: z.uuid(),
  title: z.string(),
  sourceUrl: z.string().nullable(),
  snippet: z.string(),
  score: z.number(),
});

export const PlaygroundResponseSchema = z.object({
  outcome: z.enum(ANSWER_OUTCOMES),
  answer: z.string(),
  handoff: z.boolean(),
  standaloneQuestion: z.string(),
  chunks: z.array(PlaygroundChunkSchema),
  citations: z.array(PlaygroundCitationSchema),
  threshold: z.number(),
  timings: z.object({
    rewriteMs: z.number().int().min(0),
    searchMs: z.number().int().min(0),
    generationMs: z.number().int().min(0),
    totalMs: z.number().int().min(0),
  }),
  model: z.string().nullable(),
  quota: z.object({ used: z.number().int().min(0), limit: z.number().int().min(0) }),
});

export type PlaygroundBody = z.infer<typeof PlaygroundBodySchema>;
export type PlaygroundResponse = z.infer<typeof PlaygroundResponseSchema>;

export type AssistantSettingsResponse = z.infer<typeof AssistantSettingsSchema>;
export type UpdateAssistantSettingsBody = AssistantSettingsResponse;

export const ASSISTANT_SETTINGS_FIELDS = [
  'name',
  'tone',
  'welcome',
  'fallback',
  'similarityThreshold',
  'handoffEnabled',
  'extraInstructions',
] as const satisfies readonly (keyof AssistantSettingsResponse)[];

export const defaultAssistantSettings = (locale: Locale): AssistantSettingsResponse => ({
  name: ASSISTANT_DEFAULTS.names[locale],
  tone: ASSISTANT_DEFAULTS.tone,
  welcome: { ...ASSISTANT_DEFAULTS.welcome },
  fallback: { ...ASSISTANT_DEFAULTS.fallback },
  similarityThreshold: ASSISTANT_DEFAULTS.similarityThreshold,
  handoffEnabled: ASSISTANT_DEFAULTS.handoffEnabled,
  extraInstructions: ASSISTANT_DEFAULTS.extraInstructions,
});

export const toAssistantSettingsResponse = (
  row: AssistantSettingsRow,
): AssistantSettingsResponse => ({
  name: row.name,
  tone: row.tone,
  welcome: row.welcome,
  fallback: row.fallback,
  similarityThreshold: row.similarityThreshold,
  handoffEnabled: row.handoffEnabled,
  extraInstructions: row.extraInstructions,
});

export const changedAssistantFields = (
  current: AssistantSettingsResponse,
  next: AssistantSettingsResponse,
): string[] =>
  ASSISTANT_SETTINGS_FIELDS.filter((field) => !isDeepStrictEqual(current[field], next[field]));
