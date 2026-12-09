import { isDeepStrictEqual } from 'node:util';
import {
  ASSISTANT_DEFAULTS,
  ASSISTANT_SETTINGS_LIMITS,
  ASSISTANT_TONES,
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
