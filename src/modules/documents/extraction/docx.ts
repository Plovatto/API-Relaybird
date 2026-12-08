import mammoth from 'mammoth';
import type { TextBlock } from '../../retrieval/text-block.js';
import { ExtractionError } from './errors.js';
import { htmlToBlocks, parseHtmlDocument } from './html-blocks.js';

const skipImages = mammoth.images.imgElement(() => Promise.resolve({ src: '' }));

export const extractDocx = async (bytes: Uint8Array): Promise<TextBlock[]> => {
  try {
    const { value } = await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes) },
      { convertImage: skipImages },
    );
    return htmlToBlocks(parseHtmlDocument(value));
  } catch {
    throw new ExtractionError('PROCESSING_FAILED');
  }
};
