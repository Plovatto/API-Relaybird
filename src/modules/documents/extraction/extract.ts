import type { TextBlock } from '../../retrieval/text-block.js';
import { extractDocx } from './docx.js';
import { type FaqCsvResult, parseFaqCsv } from './faq-csv.js';
import { extractHtml } from './html.js';
import { assertHasText, normalizeBlocks } from './normalize.js';
import { extractPdf } from './pdf.js';
import { decodeUtf8, extractPlainText } from './text.js';

export const EXTRACTION_KINDS = ['pdf', 'docx', 'html', 'txt', 'md', 'csv'] as const;

export type ExtractionKind = (typeof EXTRACTION_KINDS)[number];

export type ExtractedContent = { blocks: TextBlock[]; title?: string } | FaqCsvResult;

const finishBlocks = (blocks: TextBlock[], title?: string): ExtractedContent => {
  const normalized = normalizeBlocks(blocks);
  assertHasText(normalized);
  return title ? { blocks: normalized, title } : { blocks: normalized };
};

export const extract = async (
  kind: ExtractionKind,
  bytes: Uint8Array,
): Promise<ExtractedContent> => {
  switch (kind) {
    case 'pdf':
      return finishBlocks(await extractPdf(bytes));
    case 'docx':
      return finishBlocks(await extractDocx(bytes));
    case 'html': {
      const { blocks, title } = extractHtml(decodeUtf8(bytes));
      return finishBlocks(blocks, title);
    }
    case 'txt':
      return finishBlocks(extractPlainText(bytes, false));
    case 'md':
      return finishBlocks(extractPlainText(bytes, true));
    case 'csv':
      return parseFaqCsv(bytes);
  }
};
