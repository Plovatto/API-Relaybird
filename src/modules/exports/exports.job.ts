import { EXPORT_LIMITS, type ExportErrorCode } from '../../config/conversations.js';
import type { Database } from '../../database/client.js';
import { enqueue, type JobHandler } from '../../jobs/index.js';
import type { Clock } from '../../lib/clock.js';
import { z } from '../../lib/zod.js';
import { exportKey, STORAGE_DELETE_JOB, type ObjectStorage } from '../../storage/index.js';
import { conversationCsvHeader, conversationCsvRows } from './conversation-csv.js';
import { withBom } from './csv.js';
import { periodBounds } from './export-period.js';
import {
  findExport,
  findExportOrganization,
  listConversationBatch,
  listFinalMessages,
  listMemberNames,
  updateExport,
} from './exports.repository.js';

const CONVERSATION_BATCH_SIZE = 200;

const ExportPayloadSchema = z.object({
  organizationId: z.uuid(),
  exportId: z.uuid(),
});

class ExportTooLargeError extends Error {
  constructor() {
    super('export is larger than the size cap');
    this.name = 'ExportTooLargeError';
  }
}

export interface ConversationExportDeps {
  db: Database;
  storage: ObjectStorage;
  clock: Clock;
}

interface BuiltCsv {
  body: Buffer;
  rowCount: number;
}

export const createConversationExportHandler = ({
  db,
  storage,
  clock,
}: ConversationExportDeps): JobHandler => {
  const buildCsv = async (
    organizationId: string,
    period: { start: Date; end: Date },
    maskEmails: boolean,
  ): Promise<BuiltCsv> => {
    const header = conversationCsvHeader();
    const parts = [header];
    let bytes = Buffer.byteLength(withBom(header));
    let rowCount = 0;
    let afterId: string | undefined;
    for (;;) {
      const batch = await listConversationBatch(
        db,
        organizationId,
        period,
        afterId,
        CONVERSATION_BATCH_SIZE,
      );
      if (batch.length === 0) break;
      const finalMessages = await listFinalMessages(
        db,
        organizationId,
        batch.map((conversation) => conversation.id),
      );
      const memberNames = await listMemberNames(db, organizationId, [
        ...new Set(
          finalMessages.flatMap((message) =>
            message.authorMembershipId === null ? [] : [message.authorMembershipId],
          ),
        ),
      ]);
      for (const conversation of batch) {
        const rows = conversationCsvRows(
          conversation,
          finalMessages.filter((message) => message.conversationId === conversation.id),
          memberNames,
          maskEmails,
        );
        for (const row of rows) bytes += Buffer.byteLength(row);
        if (bytes > EXPORT_LIMITS.maxBytes) throw new ExportTooLargeError();
        rowCount += rows.length;
        parts.push(...rows);
      }
      afterId = batch.at(-1)?.id;
      if (batch.length < CONVERSATION_BATCH_SIZE) break;
    }
    return { body: Buffer.from(withBom(parts.join('')), 'utf8'), rowCount };
  };

  const fail = async (
    organizationId: string,
    exportId: string,
    errorCode: ExportErrorCode,
  ): Promise<void> => {
    await updateExport(db, organizationId, exportId, {
      status: 'failed',
      errorCode,
      updatedAt: clock(),
    });
  };

  const publish = async (
    organizationId: string,
    exportId: string,
    storageKey: string,
    built: BuiltCsv,
  ): Promise<void> => {
    const now = clock();
    const expiresAt = new Date(now.getTime() + EXPORT_LIMITS.ttlMs);
    await db.transaction(async (tx) => {
      await updateExport(tx, organizationId, exportId, {
        status: 'ready',
        storageKey,
        sizeBytes: built.body.byteLength,
        rowCount: built.rowCount,
        errorCode: null,
        expiresAt,
        updatedAt: now,
      });
      await enqueue(tx, {
        type: STORAGE_DELETE_JOB,
        payload: { key: storageKey },
        runAt: expiresAt,
      });
    });
  };

  return async (job) => {
    const { organizationId, exportId } = ExportPayloadSchema.parse(job.payload);
    const row = await findExport(db, organizationId, exportId);
    if (row?.status !== 'queued' && row?.status !== 'running') return;
    const organization = await findExportOrganization(db, organizationId);
    if (organization === undefined) return;
    await updateExport(db, organizationId, exportId, { status: 'running', updatedAt: clock() });
    let storageKey: string | undefined;
    try {
      const built = await buildCsv(
        organizationId,
        periodBounds(row.periodFrom, row.periodTo, organization.timezone),
        organization.isDemo,
      );
      storageKey = exportKey(organizationId, exportId);
      await storage.put(storageKey, built.body);
      await publish(organizationId, exportId, storageKey, built);
    } catch (error) {
      if (error instanceof ExportTooLargeError) {
        await fail(organizationId, exportId, 'EXPORT_TOO_LARGE');
        return;
      }
      if (job.isFinalAttempt) {
        if (storageKey !== undefined) await storage.delete(storageKey).catch(() => undefined);
        await fail(organizationId, exportId, 'PROCESSING_FAILED');
      }
      throw error;
    }
  };
};
