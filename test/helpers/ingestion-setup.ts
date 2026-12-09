import type { DocumentIngestionDeps } from '../../src/modules/documents/index.js';
import { MemoryStorage } from '../../src/storage/index.js';
import { sharedDb } from '../fixtures/app.js';
import { buildIngestionDeps, findDocumentRow } from './ingestion-harness.js';

export { ingestContext, reembedContext } from './ingestion-harness.js';

export const setupIngestion = (
  overrides: Partial<Omit<DocumentIngestionDeps, 'storage'>> = {},
  storage = new MemoryStorage(),
) => {
  const { events, handler } = buildIngestionDeps(overrides.db ?? sharedDb(), overrides, storage);
  return { storage, events, handler };
};

export const documentRow = (documentId: string) => findDocumentRow(sharedDb(), documentId);
