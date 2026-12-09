import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CHUNKING } from '../../../src/config/documents.js';
import { chunkBlocks, estimateTokens, faqChunk } from '../../../src/modules/retrieval/chunking.js';
import type { TextBlock } from '../../../src/modules/retrieval/text-block.js';

const maxCharacters = CHUNKING.maxTokens * CHUNKING.charactersPerToken;
const overlapCharacters = CHUNKING.overlapTokens * CHUNKING.charactersPerToken;

const wordArbitrary = fc.stringMatching(/^[a-z]{1,12}$/);
const sentenceArbitrary = fc
  .array(wordArbitrary, { minLength: 2, maxLength: 25 })
  .map((words) => `${words.join(' ')}.`);
const paragraphSentencesArbitrary = fc.array(sentenceArbitrary, { minLength: 1, maxLength: 40 });
const documentArbitrary = fc.array(paragraphSentencesArbitrary, { minLength: 1, maxLength: 12 });

const headingBlock = (text: string, level = 1): TextBlock => ({ kind: 'heading', level, text });
const paragraphBlock = (text: string): TextBlock => ({ kind: 'paragraph', text });

describe('estimateTokens', () => {
  it('estimates ceil(characters / 4)', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('a'.repeat(3200))).toBe(800);
  });
});

describe('chunkBlocks', () => {
  it('gives no chunks for empty input', () => {
    expect(chunkBlocks([])).toEqual([]);
    expect(chunkBlocks([paragraphBlock('   ')])).toEqual([]);
  });

  it('keeps a short document in one chunk with its token estimate', () => {
    const chunks = chunkBlocks([paragraphBlock('Hello there.'), paragraphBlock('Second one.')]);

    expect(chunks).toEqual([
      { content: 'Hello there.\n\nSecond one.', tokenCount: 7, position: 0 },
    ]);
  });

  it('starts every chunk with the heading breadcrumb', () => {
    const chunks = chunkBlocks([
      headingBlock('Delivery'),
      paragraphBlock('Intro text.'),
      headingBlock('Fees', 2),
      paragraphBlock('We charge a small fee.'),
      headingBlock('Returns'),
      paragraphBlock('Send it back.'),
    ]);

    expect(chunks.map((chunk) => chunk.content)).toEqual([
      'Delivery\nIntro text.',
      'Delivery > Fees\nWe charge a small fee.',
      'Returns\nSend it back.',
    ]);
  });

  it('numbers positions from 0 in order', () => {
    const blocks = [
      headingBlock('A'),
      paragraphBlock('x'.repeat(2000)),
      paragraphBlock('y'.repeat(2000)),
      headingBlock('B'),
      paragraphBlock('z'.repeat(2000)),
      paragraphBlock('w'.repeat(2000)),
    ];

    const chunks = chunkBlocks(blocks);

    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.map((chunk) => chunk.position)).toEqual(chunks.map((_, index) => index));
  });

  it('skips sections that have no body text', () => {
    const chunks = chunkBlocks([
      headingBlock('Empty'),
      headingBlock('Child', 2),
      paragraphBlock('Body.'),
      headingBlock('Also empty'),
    ]);

    expect(chunks.map((chunk) => chunk.content)).toEqual(['Empty > Child\nBody.']);
  });

  it('never carries overlap across a heading', () => {
    const tail = 'closing words of the first section';
    const chunks = chunkBlocks([
      headingBlock('One'),
      paragraphBlock(`${'filler '.repeat(500)}${tail}`),
      headingBlock('Two'),
      paragraphBlock('Fresh start.'),
    ]);

    const last = chunks[chunks.length - 1];
    expect(last?.content).toBe('Two\nFresh start.');
  });

  it('RF-DOC-06 no text is lost: every sentence appears in some chunk', () => {
    fc.assert(
      fc.property(documentArbitrary, (paragraphs) => {
        const blocks = paragraphs.map((sentences) => paragraphBlock(sentences.join(' ')));
        const chunks = chunkBlocks(blocks);

        for (const sentences of paragraphs) {
          for (const sentence of sentences) {
            expect(chunks.some((chunk) => chunk.content.includes(sentence))).toBe(true);
          }
        }
      }),
      { numRuns: 60 },
    );
  });

  it('RF-DOC-06 keeps every word of a giant sentence', () => {
    const words = Array.from({ length: 1500 }, (_, index) => `word${String(index)}`);
    const chunks = chunkBlocks([paragraphBlock(`${words.join(' ')}.`)]);
    const combined = chunks.map((chunk) => chunk.content).join(' ');

    for (const word of words) {
      expect(combined).toContain(word);
    }
  });

  it('RF-DOC-06 no chunk passes 800 estimated tokens', () => {
    fc.assert(
      fc.property(
        documentArbitrary,
        fc.string({ minLength: 0, maxLength: 12000 }),
        fc.stringMatching(/^[a-z]{1,30}$/),
        (paragraphs, giantSentenceSeed, headingText) => {
          const blocks: TextBlock[] = [
            headingBlock(headingText),
            ...paragraphs.map((sentences) => paragraphBlock(sentences.join(' '))),
            paragraphBlock(`${'long sentence words '.repeat(900)}end.`),
            paragraphBlock('w'.repeat(20000)),
            paragraphBlock(giantSentenceSeed),
          ];

          for (const chunk of chunkBlocks(blocks)) {
            expect(chunk.tokenCount).toBeLessThanOrEqual(CHUNKING.maxTokens);
            expect(chunk.content.length).toBeLessThanOrEqual(maxCharacters);
            expect(chunk.tokenCount).toBe(estimateTokens(chunk.content));
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it('RF-DOC-06 stays under 800 estimated tokens with a very long heading', () => {
    const chunks = chunkBlocks([
      headingBlock('H'.repeat(5000)),
      headingBlock('S'.repeat(5000), 2),
      paragraphBlock('word '.repeat(2000)),
    ]);

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(CHUNKING.maxTokens);
    }
  });

  it('RF-DOC-06 consecutive chunks of one section overlap by about 100 tokens', () => {
    fc.assert(
      fc.property(
        fc.array(paragraphSentencesArbitrary, { minLength: 4, maxLength: 12 }),
        (paragraphs) => {
          const text = paragraphs.map((sentences) => sentences.join(' '));
          const chunks = chunkBlocks([
            headingBlock('Doc'),
            ...text.map((paragraph) => paragraphBlock(paragraph)),
          ]);
          fc.pre(chunks.length > 1);
          const bodies = chunks.map((chunk) => chunk.content.slice('Doc\n'.length));

          for (let index = 1; index < bodies.length; index += 1) {
            const previous = bodies[index - 1] ?? '';
            const current = bodies[index] ?? '';
            const probe = previous.slice(-(overlapCharacters - 100));
            const found = current.indexOf(probe);

            expect(found).toBeGreaterThanOrEqual(0);
            expect(found).toBeLessThanOrEqual(100);
          }
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('faqChunk', () => {
  it('RF-DOC-03 a FAQ pair becomes exactly one chunk "Q: …\\nA: …"', () => {
    expect(faqChunk('How long is delivery?', 'Three days.')).toEqual({
      content: 'Q: How long is delivery?\nA: Three days.',
      tokenCount: estimateTokens('Q: How long is delivery?\nA: Three days.'),
      position: 0,
    });
  });

  it('does not split a 3,000-character answer', () => {
    const answer = 'a sentence. '.repeat(250).slice(0, 3000);
    const chunk = faqChunk('Question?', answer);

    expect(chunk.content).toBe(`Q: Question?\nA: ${answer}`);
  });
});
