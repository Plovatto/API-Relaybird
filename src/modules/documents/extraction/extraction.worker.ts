import { parentPort } from 'node:worker_threads';
import type { DocumentErrorCode } from '../../../database/schema/documents.js';
import { ExtractionError } from './errors.js';
import { type ExtractedContent, type ExtractionKind, extract } from './extract.js';

export type ExtractionRequest = { kind: ExtractionKind; bytes: Uint8Array };

export type ExtractionResponse =
  { ok: true; result: ExtractedContent } | { ok: false; code: DocumentErrorCode };

const failureCode = (error: unknown): DocumentErrorCode =>
  error instanceof ExtractionError ? error.code : 'PROCESSING_FAILED';

const handle = async ({ kind, bytes }: ExtractionRequest): Promise<ExtractionResponse> => {
  try {
    return { ok: true, result: await extract(kind, bytes) };
  } catch (error) {
    return { ok: false, code: failureCode(error) };
  }
};

parentPort?.once('message', (request: ExtractionRequest) => {
  void handle(request).then((response) => parentPort?.postMessage(response));
});
