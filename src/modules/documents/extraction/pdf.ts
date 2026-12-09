import { extractText, getDocumentProxy } from 'unpdf';
import { MAX_PDF_PAGES } from '../../../config/documents.js';
import type { TextBlock } from '../../retrieval/text-block.js';
import { ExtractionError } from './errors.js';
import { normalizeText } from './normalize.js';

const MAX_IMAGE_PIXELS = 16_777_216;
const PASSWORD_ERROR_NAME = 'PasswordException';
const PARAGRAPH_BREAK = /\n{2,}/;
const LINE_BREAKS = /\n/g;

const openDocument = async (bytes: Uint8Array) => {
  try {
    return await getDocumentProxy(bytes, { maxImageSize: MAX_IMAGE_PIXELS, verbosity: 0 });
  } catch (error) {
    if (error instanceof Error && error.name === PASSWORD_ERROR_NAME) {
      throw new ExtractionError('DOCUMENT_ENCRYPTED');
    }
    throw new ExtractionError('PROCESSING_FAILED');
  }
};

export const extractPdf = async (bytes: Uint8Array): Promise<TextBlock[]> => {
  const pdf = await openDocument(bytes);
  try {
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new ExtractionError('DOCUMENT_TOO_LARGE');
    }
    const { text } = await extractText(pdf, { mergePages: false });
    return text.flatMap((page) =>
      normalizeText(page)
        .split(PARAGRAPH_BREAK)
        .map((paragraph) => paragraph.replace(LINE_BREAKS, ' ').trim())
        .filter(Boolean)
        .map((paragraph): TextBlock => ({ kind: 'paragraph', text: paragraph })),
    );
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    throw new ExtractionError('PROCESSING_FAILED');
  } finally {
    await pdf.loadingTask.destroy();
  }
};
