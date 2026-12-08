import { AUDIT_EVENT_TYPES, type AuditEventType } from '../../database/schema/index.js';
import { PageQuerySchema, pageResponseSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';

export const AuditParamsSchema = z.object({ orgId: z.uuid() });

export const AuditQuerySchema = PageQuerySchema.extend({
  type: z.enum(AUDIT_EVENT_TYPES).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export const AuditEventSchema = z.object({
  id: z.uuid(),
  type: z.enum(AUDIT_EVENT_TYPES),
  actor: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  targetType: z.string().nullable(),
  targetId: z.uuid().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const AuditListResponseSchema = pageResponseSchema(AuditEventSchema);

export type AuditEventResponse = z.infer<typeof AuditEventSchema>;
export type AuditListResponse = z.infer<typeof AuditListResponseSchema>;
export type AuditQuery = z.infer<typeof AuditQuerySchema>;

export interface AuditEventInput {
  type: AuditEventType;
  actorUserId?: string | null;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
}

export interface OrganizationAuditEventInput extends AuditEventInput {
  organizationId: string;
}

export interface AuditFilters {
  type?: AuditEventType | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  cursor?: { createdAt: Date; id: string } | undefined;
  limit: number;
}
