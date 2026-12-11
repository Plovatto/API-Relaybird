import { EXPORT_ERROR_CODES, EXPORT_KINDS, EXPORT_STATUSES } from '../../config/conversations.js';
import type { ExportRow } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

export const EXPORT_JOB_TYPE = 'conversations.export';

export const ExportsOrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const ExportParamsSchema = z.object({ orgId: z.uuid(), id: z.uuid() });

export const CreateExportBodySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
});

const ExportSchema = z.object({
  id: z.uuid(),
  kind: z.enum(EXPORT_KINDS),
  status: z.enum(EXPORT_STATUSES),
  periodFrom: z.iso.date(),
  periodTo: z.iso.date(),
  rowCount: z.number().int().nullable(),
  sizeBytes: z.number().int().nullable(),
  errorCode: z.enum(EXPORT_ERROR_CODES).nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
});

export const ExportResponseSchema = z.object({ export: ExportSchema });

export const toExportResponse = (row: ExportRow): ExportResponse => ({
  export: {
    id: row.id,
    kind: row.kind,
    status: row.status,
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
    rowCount: row.rowCount,
    sizeBytes: row.sizeBytes,
    errorCode: row.errorCode,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  },
});

export type CreateExportBody = z.infer<typeof CreateExportBodySchema>;
export type ExportResponse = z.infer<typeof ExportResponseSchema>;

export interface ExportActor {
  userId: string;
  membershipId: string;
  organizationId: string;
  timezone: string;
  ip: string | undefined;
}

export interface ExportDownload {
  filename: string;
  body: Buffer;
}
