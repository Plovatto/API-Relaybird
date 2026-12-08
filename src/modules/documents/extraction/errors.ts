import type { DocumentErrorCode } from '../../../database/schema/documents.js';

export class ExtractionError extends Error {
  readonly code: DocumentErrorCode;

  constructor(code: DocumentErrorCode) {
    super(code);
    this.name = 'ExtractionError';
    this.code = code;
  }
}
