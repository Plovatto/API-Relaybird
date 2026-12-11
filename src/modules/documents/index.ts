import type { Router } from 'express';
import type { Logger } from 'pino';
import { MAX_CONCURRENT_UPLOAD_BODIES, UPLOAD_RATE_LIMIT } from '../../config/documents.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { HostResolver } from '../../lib/ssrf-guard.js';
import { createUploadReader } from '../../lib/multipart-upload.js';
import { organizationRateLimit } from '../../middleware/rate-limit.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import type { ObjectStorage } from '../../storage/index.js';
import type { AuditService } from '../audit/index.js';
import { createDocumentsRouter } from './documents.routes.js';
import { createDocumentsService } from './documents.service.js';

export interface DocumentsModuleDeps {
  db: Database;
  clock: Clock;
  storage: ObjectStorage;
  audit: AuditService;
  logger: Logger;
  urlResolver?: HostResolver;
  realtime?: RealtimeHub;
}

export const createDocumentsModule = (deps: DocumentsModuleDeps): { router: Router } => ({
  router: createDocumentsRouter({
    service: createDocumentsService(deps),
    readUpload: createUploadReader(MAX_CONCURRENT_UPLOAD_BODIES),
    uploadRateLimit: organizationRateLimit(UPLOAD_RATE_LIMIT),
  }),
});

export { registerDocumentsOpenApi } from './documents.openapi.js';
export {
  createDocumentIngestionHandler,
  DOCUMENT_INGEST_HANDLER_OPTIONS,
  type DocumentIngestionDeps,
  type PageFetcher,
} from './ingestion.job.js';
export { sumDocumentTotals } from './documents.repository.js';
