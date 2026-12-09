import { CHUNKING } from '../../config/documents.js';
import type { TextBlock } from './text-block.js';

export interface Chunk {
  content: string;
  tokenCount: number;
  position: number;
}

export interface ChunkingOptions {
  maxTokens: number;
  overlapTokens: number;
  charactersPerToken: number;
}

interface Unit {
  text: string;
  joiner: string;
}

interface Section {
  breadcrumb: string;
  paragraphs: string[];
}

const BREADCRUMB_SEPARATOR = ' > ';
const PARAGRAPH_JOINER = '\n\n';
const INLINE_JOINER = ' ';
const BREADCRUMB_BODY_SEPARATOR = '\n';
const MAX_BREADCRUMB_SHARE = 0.5;

export function estimateTokens(
  text: string,
  charactersPerToken: number = CHUNKING.charactersPerToken,
): number {
  return Math.ceil(text.length / charactersPerToken);
}

export function faqChunk(question: string, answer: string): Chunk {
  const content = `Q: ${question}\nA: ${answer}`;
  return { content, tokenCount: estimateTokens(content), position: 0 };
}

export function chunkBlocks(
  blocks: readonly TextBlock[],
  options: ChunkingOptions = CHUNKING,
): Chunk[] {
  const maxCharacters = options.maxTokens * options.charactersPerToken;
  const overlapCharacters = options.overlapTokens * options.charactersPerToken;
  const chunks: Chunk[] = [];

  for (const section of groupSections(blocks)) {
    const prefix = buildPrefix(
      section.breadcrumb,
      Math.floor(maxCharacters * MAX_BREADCRUMB_SHARE),
    );
    const bodyBudget = maxCharacters - prefix.length;
    const unitBudget = bodyBudget - overlapCharacters - PARAGRAPH_JOINER.length;
    const units = section.paragraphs.flatMap((paragraph) => splitParagraph(paragraph, unitBudget));

    for (const body of packUnits(units, bodyBudget, overlapCharacters)) {
      const content = `${prefix}${body}`;
      chunks.push({
        content,
        tokenCount: estimateTokens(content, options.charactersPerToken),
        position: chunks.length,
      });
    }
  }

  return chunks;
}

function groupSections(blocks: readonly TextBlock[]): Section[] {
  const sections: Section[] = [];
  const path: { level: number; text: string }[] = [];
  let current: Section = { breadcrumb: '', paragraphs: [] };

  const closeCurrent = (): void => {
    if (current.paragraphs.length > 0) {
      sections.push(current);
    }
  };

  for (const block of blocks) {
    const text = block.text.trim();
    if (block.kind === 'heading') {
      if (text === '') {
        continue;
      }
      closeCurrent();
      while ((path[path.length - 1]?.level ?? 0) >= block.level) {
        path.pop();
      }
      path.push({ level: block.level, text });
      current = {
        breadcrumb: path.map((entry) => entry.text).join(BREADCRUMB_SEPARATOR),
        paragraphs: [],
      };
    } else if (text !== '') {
      current.paragraphs.push(text);
    }
  }
  closeCurrent();

  return sections;
}

function buildPrefix(breadcrumb: string, maxLength: number): string {
  if (breadcrumb === '') {
    return '';
  }
  return `${breadcrumb.slice(0, maxLength)}${BREADCRUMB_BODY_SEPARATOR}`;
}

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });

function splitParagraph(paragraph: string, maxLength: number): Unit[] {
  if (paragraph.length <= maxLength) {
    return [{ text: paragraph, joiner: PARAGRAPH_JOINER }];
  }

  const pieces: string[] = [];
  for (const { segment } of sentenceSegmenter.segment(paragraph)) {
    const sentence = segment.trim();
    if (sentence === '') {
      continue;
    }
    if (sentence.length <= maxLength) {
      pieces.push(sentence);
    } else {
      pieces.push(...splitWords(sentence, maxLength));
    }
  }

  return pieces.map((text, index) => ({
    text,
    joiner: index === 0 ? PARAGRAPH_JOINER : INLINE_JOINER,
  }));
}

function splitWords(sentence: string, maxLength: number): string[] {
  const pieces: string[] = [];
  for (const word of sentence.split(/\s+/)) {
    for (let start = 0; start < word.length; start += maxLength) {
      pieces.push(word.slice(start, start + maxLength));
    }
  }
  return pieces;
}

function packUnits(units: readonly Unit[], budget: number, overlapCharacters: number): string[] {
  const bodies: string[] = [];
  let current = '';

  for (const unit of units) {
    const candidate = current === '' ? unit.text : `${current}${unit.joiner}${unit.text}`;
    if (candidate.length <= budget) {
      current = candidate;
      continue;
    }
    bodies.push(current);
    const overlap = overlapTail(current, overlapCharacters);
    current = overlap === '' ? unit.text : `${overlap}${unit.joiner}${unit.text}`;
  }

  if (current !== '') {
    bodies.push(current);
  }

  return bodies;
}

function overlapTail(body: string, overlapCharacters: number): string {
  if (body.length <= overlapCharacters) {
    return body;
  }
  const start = body.length - overlapCharacters;
  const tail = body.slice(start);
  if (/\s/.test(body.charAt(start - 1))) {
    return tail.trimStart();
  }
  const firstBreak = tail.search(/\s/);
  return firstBreak === -1 ? tail : tail.slice(firstBreak).trimStart();
}
