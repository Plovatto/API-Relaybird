import { v7 as uuidv7 } from 'uuid';
import { EXPORT_LIMITS } from '../../config/conversations.js';
import type { Database } from '../../database/client.js';
import { lockOrganization } from '../../database/locks.js';
import { enqueue } from '../../jobs/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import type { ObjectStorage } from '../../storage/index.js';
import type { AuditService } from '../audit/index.js';
import { inclusiveDays, localDate } from './export-period.js';
import {
  EXPORT_JOB_TYPE,
  toExportResponse,
  type CreateExportBody,
  type ExportActor,
  type ExportDownload,
  type ExportResponse,
} from './exports.model.js';
import { findExport, insertExport, listExportsSince } from './exports.repository.js';

export interface ExportsServiceDeps {
  db: Database;
  storage: ObjectStorage;
  clock: Clock;
  audit: AuditService;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const validationFailed = (fields: Record<string, string[]>) =>
  new AppError(400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED, { fields });

const periodErrors = (
  { from, to }: CreateExportBody,
  today: string,
): Record<string, string[]> | undefined => {
  if (from > to) return { to: ['must not be before from'] };
  if (inclusiveDays(from, to) > EXPORT_LIMITS.maxPeriodDays) {
    return { to: [`the period is at most ${String(EXPORT_LIMITS.maxPeriodDays)} days`] };
  }
  if (to > today) return { to: ['must not be after today'] };
  return undefined;
};

export const createExportsService = ({ db, storage, clock, audit }: ExportsServiceDeps) => {
  const create = async (actor: ExportActor, body: CreateExportBody): Promise<ExportResponse> => {
    const now = clock();
    const fields = periodErrors(body, localDate(now, actor.timezone));
    if (fields) throw validationFailed(fields);
    return db.transaction(async (tx) => {
      await lockOrganization(tx, actor.organizationId);
      const { windowMs, limit } = EXPORT_LIMITS.requestRateLimit;
      const recent = await listExportsSince(
        tx,
        actor.organizationId,
        new Date(now.getTime() - windowMs),
      );
      if (recent.length >= limit) {
        const oldest = Math.min(...recent.map((row) => row.createdAt.getTime()));
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldest + windowMs - now.getTime()) / 1000),
        );
        throw new AppError(429, 'RATE_LIMITED', messages.RATE_LIMITED, { retryAfterSeconds });
      }
      const created = await insertExport(tx, actor.organizationId, {
        id: uuidv7(),
        requestedBy: actor.membershipId,
        kind: 'conversations',
        status: 'queued',
        periodFrom: body.from,
        periodTo: body.to,
        createdAt: now,
        updatedAt: now,
      });
      await audit.record(tx, {
        organizationId: actor.organizationId,
        type: 'conversations.exported',
        actorUserId: actor.userId,
        targetType: 'export',
        targetId: created.id,
        metadata: { from: body.from, to: body.to },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      await enqueue(tx, {
        type: EXPORT_JOB_TYPE,
        payload: { organizationId: actor.organizationId, exportId: created.id },
        maxAttempts: EXPORT_LIMITS.maxAttempts,
      });
      return toExportResponse(created);
    });
  };

  const get = async (organizationId: string, id: string): Promise<ExportResponse> => {
    const row = await findExport(db, organizationId, id);
    if (!row) throw notFound();
    return toExportResponse(row);
  };

  const download = async (organizationId: string, id: string): Promise<ExportDownload> => {
    const row = await findExport(db, organizationId, id);
    if (
      row?.status !== 'ready' ||
      row.storageKey === null ||
      row.expiresAt === null ||
      row.expiresAt.getTime() <= clock().getTime()
    ) {
      throw notFound();
    }
    const body = await storage.get(row.storageKey);
    if (!body) throw notFound();
    return {
      filename: `relaybird-conversations-${row.periodFrom}_${row.periodTo}.csv`,
      body,
    };
  };

  return { create, get, download };
};

export type ExportsService = ReturnType<typeof createExportsService>;
