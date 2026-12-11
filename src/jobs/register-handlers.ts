import type { Logger } from 'pino';
import { DOCUMENT_INGEST_JOB } from '../config/documents.js';
import { RETENTION_JOB, type RetentionMode } from '../config/retention.js';
import { WEBHOOK_DELIVER_JOB } from '../config/webhooks.js';
import type { Database } from '../database/client.js';
import type { Clock } from '../lib/clock.js';
import type { LlmProvider } from '../llm/types.js';
import type { StripeGateway } from '../modules/billing/index.js';
import {
  createDocumentIngestionHandler,
  DOCUMENT_INGEST_HANDLER_OPTIONS,
  type PageFetcher,
} from '../modules/documents/index.js';
import type { TextExtractor } from '../modules/documents/extraction/text-extractor.js';
import { createConversationExportHandler, EXPORT_JOB_TYPE } from '../modules/exports/index.js';
import { createAuditService } from '../modules/audit/index.js';
import {
  createOrganizationPurgeHandler,
  ORGANIZATION_PURGE_JOB,
} from '../modules/organizations/index.js';
import {
  createRetentionHandler,
  type RetentionLock,
  type RetentionSummarySink,
} from '../modules/retention/index.js';
import { createWebhookDeliveryHandler, createWebhookSecretBox } from '../modules/webhooks/index.js';
import type { RealtimeHub } from '../sockets/realtime-hub.js';
import {
  createStorageDeleteHandler,
  STORAGE_DELETE_JOB,
  type ObjectStorage,
} from '../storage/index.js';
import { HandlerRegistry } from './registry.js';

export interface JobHandlerDeps {
  db: Database;
  storage: ObjectStorage;
  llm: LlmProvider;
  extractor: TextExtractor;
  fetchPage: PageFetcher;
  realtime: RealtimeHub;
  clock: Clock;
  logger: Logger;
  embedDailyLimit: number;
  webhookDelivery?: { encryptionKey: string; allowLoopback: boolean };
  stripe?: StripeGateway;
  retention?: { mode: RetentionMode; lock: RetentionLock; summary?: RetentionSummarySink };
}

export const registerJobHandlers = ({
  db,
  storage,
  clock,
  webhookDelivery,
  retention,
  ...ingestion
}: JobHandlerDeps): HandlerRegistry => {
  const registry = new HandlerRegistry()
    .register(ORGANIZATION_PURGE_JOB, createOrganizationPurgeHandler(db, storage, ingestion.logger))
    .register(STORAGE_DELETE_JOB, createStorageDeleteHandler(storage))
    .register(EXPORT_JOB_TYPE, createConversationExportHandler({ db, storage, clock }))
    .register(
      DOCUMENT_INGEST_JOB.type,
      createDocumentIngestionHandler({ db, storage, clock, ...ingestion }),
      DOCUMENT_INGEST_HANDLER_OPTIONS,
    );
  if (webhookDelivery) {
    registry.register(
      WEBHOOK_DELIVER_JOB,
      createWebhookDeliveryHandler({
        db,
        clock,
        logger: ingestion.logger,
        audit: createAuditService({ clock }),
        secretBox: createWebhookSecretBox(webhookDelivery.encryptionKey),
        allowLoopback: webhookDelivery.allowLoopback,
      }),
    );
  }
  if (retention) {
    registry.register(
      RETENTION_JOB,
      createRetentionHandler({
        db,
        clock: ingestion.clock,
        logger: ingestion.logger,
        ...retention,
      }),
    );
  }
  return registry;
};
