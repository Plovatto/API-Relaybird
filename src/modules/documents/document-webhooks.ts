import type { Database } from '../../database/client.js';
import type { DocumentErrorCode } from '../../database/schema/index.js';
import { emitWebhookEvent, type WebhookEventsPort } from '../webhooks/index.js';
import { findDocumentEventRow, type IngestionRun } from './ingestion.repository.js';

interface DocumentWebhooksDeps {
  db: Database;
  webhooks: WebhookEventsPort;
}

export const createDocumentWebhooks = ({ db, webhooks }: DocumentWebhooksDeps) => {
  const load = async ({ organizationId, documentId }: IngestionRun) => {
    const row = await findDocumentEventRow(db, organizationId, documentId);
    if (row === undefined) throw new Error('missing document');
    return row;
  };

  return {
    ready: (run: IngestionRun): Promise<void> =>
      emitWebhookEvent(webhooks, run.organizationId, 'document.ready', async () => {
        const { title, sourceType, chunkCount } = await load(run);
        return { documentId: run.documentId, title, sourceType, chunkCount };
      }),

    failed: (run: IngestionRun, errorCode: DocumentErrorCode): Promise<void> =>
      emitWebhookEvent(webhooks, run.organizationId, 'document.failed', async () => {
        const { title, sourceType } = await load(run);
        return { documentId: run.documentId, title, sourceType, errorCode };
      }),
  };
};
