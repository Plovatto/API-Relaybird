import { parseHTML } from 'linkedom';
import type { TextBlock } from '../../retrieval/text-block.js';
import { normalizeBlocks } from './normalize.js';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export interface HtmlNode {
  nodeType: number;
  nodeValue: string | null;
  textContent: string | null;
  localName?: string;
  childNodes: ArrayLike<HtmlNode>;
}

export interface HtmlDocument extends HtmlNode {
  title: string;
  body: HtmlNode | null;
}

const IGNORED_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head', 'svg']);
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'dd',
  'details',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'header',
  'hr',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'tfoot',
  'thead',
  'ul',
]);
const HEADING_PATTERN = /^h([1-6])$/;
const WHITESPACE_RUNS = /\s+/g;
const LIST_ITEM_PREFIX = '- ';
const CELL_SEPARATOR = ' | ';

export const parseHtmlDocument = (html: string): HtmlDocument =>
  (parseHTML(html) as unknown as { document: HtmlDocument }).document;

const elementChildren = (node: HtmlNode) =>
  Array.from(node.childNodes).filter((child) => child.nodeType === ELEMENT_NODE);

const inlineText = (node: HtmlNode): string =>
  (node.textContent ?? '').replace(WHITESPACE_RUNS, ' ');

export const htmlToBlocks = (root: HtmlNode): TextBlock[] => {
  const blocks: TextBlock[] = [];
  let buffer = '';
  let pendingPrefix = '';

  const flush = () => {
    const text = buffer.replace(WHITESPACE_RUNS, ' ').trim();
    buffer = '';
    if (text) {
      blocks.push({ kind: 'paragraph', text: `${pendingPrefix}${text}` });
      pendingPrefix = '';
    }
  };

  const visit = (node: HtmlNode) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === TEXT_NODE) {
        buffer += child.nodeValue ?? '';
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      const tag = child.localName ?? '';
      if (IGNORED_TAGS.has(tag)) continue;
      const heading = HEADING_PATTERN.exec(tag);
      if (heading) {
        flush();
        blocks.push({ kind: 'heading', level: Number(heading[1]), text: inlineText(child) });
      } else if (tag === 'tr') {
        flush();
        const cells = elementChildren(child)
          .map((cell) => inlineText(cell).trim())
          .filter(Boolean);
        if (cells.length > 0) blocks.push({ kind: 'paragraph', text: cells.join(CELL_SEPARATOR) });
      } else if (tag === 'li') {
        flush();
        pendingPrefix = LIST_ITEM_PREFIX;
        visit(child);
        flush();
        pendingPrefix = '';
      } else if (BLOCK_TAGS.has(tag)) {
        flush();
        visit(child);
        flush();
      } else if (tag === 'br') {
        buffer += ' ';
      } else {
        visit(child);
      }
    }
  };

  visit(root);
  flush();
  return normalizeBlocks(blocks);
};
