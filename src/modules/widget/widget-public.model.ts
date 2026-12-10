import { VISITOR_LIMITS, WIDGET_POSITIONS, WIDGET_PUBLIC_KEY } from '../../config/widget.js';
import { LOCALES } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

const PUBLIC_KEY_PATTERN = new RegExp(
  `^${WIDGET_PUBLIC_KEY.prefix}[A-Za-z0-9]{${String(WIDGET_PUBLIC_KEY.randomLength)}}$`,
);

export const isPublicKey = (value: unknown): value is string =>
  typeof value === 'string' && PUBLIC_KEY_PATTERN.test(value);

const LocalizedTextSchema = z.object({ pt: z.string(), en: z.string() });

export const WidgetConfigParamsSchema = z.object({ publicKey: z.string() });

export const PublicWidgetConfigSchema = z.object({
  organizationName: z.string(),
  assistantName: z.string(),
  color: z.string(),
  position: z.enum(WIDGET_POSITIONS),
  launcherLabel: z.string().nullable(),
  welcome: LocalizedTextSchema,
  defaultLocale: z.enum(LOCALES),
  allowedDomains: z.array(z.string()),
  testMode: z.boolean(),
  showBadge: z.boolean(),
  handoffEnabled: z.boolean(),
});

export const CreateVisitorSessionBodySchema = z.object({
  publicKey: z.string(),
  locale: z.enum(LOCALES),
  pageOrigin: z.string().max(VISITOR_LIMITS.pageUrlMaxLength).optional(),
});

export const VisitorSessionResponseSchema = z.object({
  token: z.string(),
  visitor: z.object({ id: z.uuid(), locale: z.enum(LOCALES) }),
  expiresAt: z.iso.datetime(),
});

export type PublicWidgetConfig = z.infer<typeof PublicWidgetConfigSchema>;
export type CreateVisitorSessionBody = z.infer<typeof CreateVisitorSessionBodySchema>;
export type VisitorSessionResponse = z.infer<typeof VisitorSessionResponseSchema>;
