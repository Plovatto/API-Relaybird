import { type ExtractedContent, type ExtractionKind, extract } from './extract.js';

export interface TextExtractor {
  extract(kind: ExtractionKind, bytes: Uint8Array): Promise<ExtractedContent>;
}

export const createInlineExtractor = (): TextExtractor => ({ extract });
