import { MIN_EXTRACTED_CHARACTERS } from '../../../config/documents.js';
import type { TextBlock } from '../../retrieval/text-block.js';
import { ExtractionError } from './errors.js';

const LINE_BREAKS = /\r\n|\r|\p{Zl}|\p{Zp}/gu;
const CONTROL_CHARACTERS = /\p{Cc}/gu;
const FORMAT_CHARACTERS = /\p{Cf}/gu;
const HORIZONTAL_SPACE_RUNS = /[^\S\n]+/g;
const SPACE_AROUND_NEWLINES = / *\n */g;
const BLANK_LINE_RUNS = /\n{3,}/g;
const NEWLINE_RUNS = /\n+/g;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/gu;

const keepNewlineAndTab = (character: string): string =>
  character === '\n' || character === '\t' ? character : '';

export const normalizeText = (text: string): string =>
  text
    .normalize('NFC')
    .replace(LINE_BREAKS, '\n')
    .replace(CONTROL_CHARACTERS, keepNewlineAndTab)
    .replace(FORMAT_CHARACTERS, '')
    .replace(HORIZONTAL_SPACE_RUNS, ' ')
    .replace(SPACE_AROUND_NEWLINES, '\n')
    .replace(BLANK_LINE_RUNS, '\n\n')
    .trim();

const normalizeInline = (text: string): string => normalizeText(text).replace(NEWLINE_RUNS, ' ');

export const countLettersAndDigits = (text: string): number =>
  text.match(LETTER_OR_DIGIT)?.length ?? 0;

export const normalizeBlocks = (blocks: readonly TextBlock[]): TextBlock[] =>
  blocks.flatMap((block): TextBlock[] => {
    if (block.kind === 'heading') {
      const text = normalizeInline(block.text);
      return text ? [{ kind: 'heading', level: block.level, text }] : [];
    }
    const text = normalizeText(block.text);
    return text ? [{ kind: 'paragraph', text }] : [];
  });

export const assertHasText = (blocks: readonly TextBlock[]): void => {
  const total = blocks.reduce((sum, block) => sum + countLettersAndDigits(block.text), 0);
  if (total < MIN_EXTRACTED_CHARACTERS) {
    throw new ExtractionError('DOCUMENT_NO_TEXT');
  }
};

export const normalizeTitle = (title: string | null | undefined): string | undefined => {
  const normalized = normalizeInline(title ?? '');
  return normalized || undefined;
};
