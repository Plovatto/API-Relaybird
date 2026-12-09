import { Readability } from '@mozilla/readability';
import { DOCUMENT_TITLE_MAX_LENGTH } from '../../../config/documents.js';
import type { TextBlock } from '../../retrieval/text-block.js';
import { htmlToBlocks, parseHtmlDocument } from './html-blocks.js';
import { normalizeTitle } from './normalize.js';

export interface HtmlExtraction {
  blocks: TextBlock[];
  title?: string;
}

const readMainContent = (html: string) => {
  try {
    return new Readability(parseHtmlDocument(html)).parse();
  } catch {
    return null;
  }
};

export const extractHtml = (html: string): HtmlExtraction => {
  const article = readMainContent(html);
  const mainBlocks = article?.content ? htmlToBlocks(parseHtmlDocument(article.content)) : [];
  const page = parseHtmlDocument(html);
  const blocks = mainBlocks.length > 0 ? mainBlocks : htmlToBlocks(page.body ?? page);
  const title = normalizeTitle(article?.title || page.title)?.slice(0, DOCUMENT_TITLE_MAX_LENGTH);
  return title ? { blocks, title } : { blocks };
};
