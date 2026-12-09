import { DOCUMENT_INGEST_JOB } from '../../config/documents.js';
import type { Database } from '../../database/client.js';
import type { DocumentStatus } from '../../database/schema/index.js';
import { enqueue } from '../../jobs/enqueue.js';
import { requeueDocument } from './documents.repository.js';

export interface IngestionOptions {
  reembed?: boolean;
}

export const enqueueDocumentIngestion = (
  db: Database,
  documentId: string,
  revision: number,
  { reembed = false }: IngestionOptions = {},
): Promise<string> =>
  enqueue(db, {
    type: DOCUMENT_INGEST_JOB.type,
    payload: reembed ? { documentId, revision, reembed } : { documentId, revision },
    maxAttempts: DOCUMENT_INGEST_JOB.maxAttempts,
  });

export interface RequeueIngestionInput extends IngestionOptions {
  organizationId: string;
  documentId: string;
  currentStatus: DocumentStatus;
  now: Date;
}

export const requeueDocumentIngestion = async (
  db: Database,
  { organizationId, documentId, currentStatus, now, reembed }: RequeueIngestionInput,
): Promise<number | undefined> => {
  const revision = await requeueDocument(db, organizationId, documentId, currentStatus, now);
  if (revision === undefined) return undefined;
  await enqueueDocumentIngestion(
    db,
    documentId,
    revision,
    reembed === undefined ? {} : { reembed },
  );
  return revision;
};
