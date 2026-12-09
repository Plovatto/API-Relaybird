import type { TextBlock } from '../../retrieval/text-block.js';
import { normalizeText } from './normalize.js';

const MARKDOWN_HEADING = /^(#{1,6})[^\S\n]+(.+?)(?:[^\S\n]+#+)?$/;

export const decodeUtf8 = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes);

export const extractPlainText = (bytes: Uint8Array, markdown: boolean): TextBlock[] => {
  const blocks: TextBlock[] = [];
  let lines: string[] = [];

  const flush = () => {
    if (lines.length > 0) {
      blocks.push({ kind: 'paragraph', text: lines.join('\n') });
      lines = [];
    }
  };

  for (const line of normalizeText(decodeUtf8(bytes)).split('\n')) {
    const heading = markdown ? MARKDOWN_HEADING.exec(line) : null;
    if (heading?.[1] && heading[2]) {
      flush();
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] });
    } else if (line === '') {
      flush();
    } else {
      lines.push(line);
    }
  }
  flush();
  return blocks;
};
