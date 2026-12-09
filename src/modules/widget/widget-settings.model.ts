import { isDeepStrictEqual } from 'node:util';
import { WIDGET_COLOR_PATTERN, WIDGET_LIMITS, WIDGET_POSITIONS } from '../../config/widget.js';
import type { WidgetSettings } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';
import { DOMAIN_ENTRY_MESSAGES, parseDomainEntry } from './domain-entries.js';

export const WidgetParamsSchema = z.object({ orgId: z.uuid() });

export const WidgetSettingsBodySchema = z
  .object({
    color: z
      .string()
      .trim()
      .toLowerCase()
      .regex(new RegExp(WIDGET_COLOR_PATTERN), 'must be a hex color such as #2563eb'),
    position: z.enum(WIDGET_POSITIONS),
    launcherLabel: z.string().trim().min(1).max(WIDGET_LIMITS.launcherLabelMaxLength).nullable(),
    allowedDomains: z.array(z.string()).max(WIDGET_LIMITS.maxAllowedDomains),
    testMode: z.boolean(),
    hideBadge: z.boolean(),
  })
  .superRefine((body, context) => {
    body.allowedDomains.forEach((entry, index) => {
      const result = parseDomainEntry(entry, body.testMode);
      if (!result.valid) {
        context.addIssue({
          code: 'custom',
          message: DOMAIN_ENTRY_MESSAGES[result.problem],
          path: ['allowedDomains', index],
        });
      }
    });
  });

export const WidgetInstallationSchema = z.object({
  origin: z.string(),
  lastSeenAt: z.iso.datetime(),
});

export const WidgetSettingsResponseSchema = z.object({
  publicKey: z.string(),
  color: z.string(),
  position: z.enum(WIDGET_POSITIONS),
  launcherLabel: z.string().nullable(),
  allowedDomains: z.array(z.string()),
  testMode: z.boolean(),
  hideBadge: z.boolean(),
  installations: z.array(WidgetInstallationSchema).max(WIDGET_LIMITS.installationsMaxItems),
});

export type WidgetSettingsBody = z.infer<typeof WidgetSettingsBodySchema>;
export type WidgetInstallation = z.infer<typeof WidgetInstallationSchema>;
export type WidgetSettingsResponse = z.infer<typeof WidgetSettingsResponseSchema>;

export const WIDGET_SETTINGS_FIELDS = [
  'color',
  'position',
  'launcherLabel',
  'allowedDomains',
  'testMode',
  'hideBadge',
] as const satisfies readonly (keyof WidgetSettingsBody)[];

export const toWidgetSettingsBody = (row: WidgetSettings): WidgetSettingsBody => ({
  color: row.color,
  position: row.position,
  launcherLabel: row.launcherLabel,
  allowedDomains: row.allowedDomains,
  testMode: row.testMode,
  hideBadge: row.hideBadge,
});

export const toWidgetSettingsResponse = (
  row: WidgetSettings,
  installations: WidgetInstallation[],
): WidgetSettingsResponse => ({
  publicKey: row.publicKey,
  ...toWidgetSettingsBody(row),
  installations,
});

export const changedWidgetFields = (
  current: WidgetSettingsBody,
  next: WidgetSettingsBody,
): string[] =>
  WIDGET_SETTINGS_FIELDS.filter((field) => !isDeepStrictEqual(current[field], next[field]));
