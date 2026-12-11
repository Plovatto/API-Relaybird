import { ACCOUNT_EXPORT_FORMAT, ACCOUNT_EXPORT_VERSION } from '../../config/account-export.js';
import { PRESENCE_STATUSES } from '../../config/conversations.js';
import { AUDIT_EVENT_TYPES, LOCALES, ROLES, THEMES } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

export const AccountExportSchema = z.object({
  format: z.literal(ACCOUNT_EXPORT_FORMAT),
  version: z.literal(ACCOUNT_EXPORT_VERSION),
  exportedAt: z.iso.datetime(),
  user: z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    locale: z.enum(LOCALES),
    theme: z.enum(THEMES),
    createdAt: z.iso.datetime(),
  }),
  memberships: z.array(
    z.object({
      organizationId: z.uuid(),
      organizationName: z.string(),
      role: z.enum(ROLES),
      displayName: z.string().nullable(),
      presence: z.enum(PRESENCE_STATUSES),
      joinedAt: z.iso.datetime(),
      lastSeenAt: z.iso.datetime().nullable(),
    }),
  ),
  sessions: z.array(
    z.object({
      id: z.uuid(),
      createdAt: z.iso.datetime(),
      lastUsedAt: z.iso.datetime(),
      expiresAt: z.iso.datetime(),
      revokedAt: z.iso.datetime().nullable(),
      userAgent: z.string().nullable(),
      ip: z.string().nullable(),
      current: z.boolean(),
    }),
  ),
  recoveryCodes: z.object({ total: z.number().int(), used: z.number().int() }),
  auditEvents: z.array(
    z.object({
      organizationId: z.uuid(),
      type: z.enum(AUDIT_EVENT_TYPES),
      targetType: z.string().nullable(),
      createdAt: z.iso.datetime(),
      ip: z.string().nullable(),
    }),
  ),
  agentMessages: z.array(z.object({ organizationId: z.uuid(), count: z.number().int() })),
});

export type AccountExport = z.infer<typeof AccountExportSchema>;
