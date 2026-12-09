import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findUrlSpans } from '../../../src/modules/assistant/sanitize-links.js';
import {
  validateAnswer,
  type ValidationResult,
  type ValidationSource,
} from '../../../src/modules/assistant/validation.js';

const makeSource = (
  ordinal: number,
  overrides: Partial<ValidationSource> = {},
): ValidationSource => ({
  ordinal,
  chunkId: `chunk-${String(ordinal)}`,
  documentId: `document-${String(ordinal)}`,
  title: `Title ${String(ordinal)}`,
  sourceUrl: null,
  content: `Content of source ${String(ordinal)}.`,
  score: ordinal / 10,
  ...overrides,
});

const makeSources = (count: number): ValidationSource[] =>
  Array.from({ length: count }, (_, index) => makeSource(index + 1));

const expectAnswer = (result: ValidationResult) => {
  if (result.kind !== 'answer') throw new Error(`expected an answer, got ${result.reason}`);
  return result;
};

describe('validateAnswer fallbacks', () => {
  it('RN-10 an answer without a citation becomes the fallback', () => {
    expect(validateAnswer('The store opens at nine.', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_citation',
    });
  });

  it('RN-10 an empty answer becomes the fallback', () => {
    expect(validateAnswer('', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_citation',
    });
    expect(validateAnswer('   ', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_citation',
    });
  });

  it('RN-10 an answer citing [7] with 6 sources becomes the fallback', () => {
    expect(validateAnswer('It opens at nine [7].', makeSources(6))).toEqual({
      kind: 'fallback',
      reason: 'invalid_citation',
    });
  });

  it('RN-10 one invalid marker among valid ones becomes the fallback', () => {
    expect(validateAnswer('Nine [1] and ten [4].', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'invalid_citation',
    });
  });

  it.each(['[0]', '[7]', '[99999999999999999999]'])(
    'RN-10 the marker %s is outside 1..k and becomes the fallback',
    (marker) => {
      expect(validateAnswer(`Opens at nine ${marker}.`, makeSources(6))).toEqual({
        kind: 'fallback',
        reason: 'invalid_citation',
      });
    },
  );

  it('RN-10 any marker becomes invalid when no source was sent', () => {
    expect(validateAnswer('Opens at nine [1].', [])).toEqual({
      kind: 'fallback',
      reason: 'invalid_citation',
    });
  });

  it('RN-10 NO_ANSWER alone becomes the fallback', () => {
    expect(validateAnswer('NO_ANSWER', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_answer',
    });
  });

  it('RN-10 NO_ANSWER inside text becomes the fallback even with a valid citation', () => {
    expect(validateAnswer('I could not find it [1]. NO_ANSWER', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_answer',
    });
    expect(validateAnswer('no_answer', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_answer',
    });
  });

  it('RN-10 a numbered link label is not a citation marker', () => {
    expect(validateAnswer('See [1](https://example.test/a) for details.', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_citation',
    });
  });

  it('RN-10 other bracketed text is not a citation marker', () => {
    expect(validateAnswer('Opens [soon] at [a1] or [1 2] or [1,].', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_citation',
    });
  });

  it('RN-10 a citation group with an out-of-range number becomes the fallback', () => {
    expect(validateAnswer('Closed on Mondays [1, 4].', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'invalid_citation',
    });
    expect(validateAnswer('Closed on Mondays [0,1].', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'invalid_citation',
    });
  });

  it('RN-10 a group label before a link is not a citation', () => {
    expect(validateAnswer('See [1, 2](https://example.test/a).', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_citation',
    });
  });

  it('RN-10 a group with more than six numbers is not a citation', () => {
    expect(validateAnswer('Opens [1, 1, 1, 1, 1, 1, 1].', makeSources(3))).toEqual({
      kind: 'fallback',
      reason: 'no_citation',
    });
  });
});

describe('validateAnswer citations', () => {
  it('RN-10 returns the answer with its citations when markers are valid', () => {
    const sources = [
      makeSource(1, { sourceUrl: 'https://example.test/hours' }),
      makeSource(2),
      makeSource(3),
    ];
    const result = expectAnswer(validateAnswer('  Opens at nine [1].  ', sources));

    expect(result.text).toBe('Opens at nine [1].');
    expect(result.citations).toEqual([
      {
        ordinal: 1,
        chunkId: 'chunk-1',
        documentId: 'document-1',
        title: 'Title 1',
        sourceUrl: 'https://example.test/hours',
        snippet: 'Content of source 1.',
        score: 0.1,
      },
    ]);
  });

  it('RF-AI-07 a citation group is accepted and rewritten as single markers', () => {
    const result = expectAnswer(
      validateAnswer('Closed on Mondays all year [1, 2]. Also [3,1] and [2 , 3].', makeSources(3)),
    );

    expect(result.text).toBe('Closed on Mondays all year [1][2]. Also [3][1] and [2][3].');
    expect(result.citations.map((citation) => citation.ordinal)).toEqual([1, 2, 3]);
  });

  it('RF-AI-07 separate and grouped markers are accepted together', () => {
    const result = expectAnswer(validateAnswer('Open [1], [2] and [1, 2, 3].', makeSources(3)));

    expect(result.text).toBe('Open [1], [2] and [1][2][3].');
    expect(result.citations.map((citation) => citation.ordinal)).toEqual([1, 2, 3]);
  });

  it('RF-AI-07 a group label before a link keeps the link and the single citation', () => {
    const sources = [makeSource(1, { sourceUrl: 'https://example.test/a' }), makeSource(2)];
    const result = expectAnswer(
      validateAnswer('See [1, 2](https://example.test/a) now [2].', sources),
    );

    expect(result.text).toBe('See [1, 2](https://example.test/a) now [2].');
    expect(result.citations.map((citation) => citation.ordinal)).toEqual([2]);
  });

  it('RN-10 citations are unique and follow first-appearance order', () => {
    const result = expectAnswer(
      validateAnswer('Second [3] first [1] again [3][1] and [2].', makeSources(4)),
    );

    expect(result.citations.map((citation) => citation.ordinal)).toEqual([3, 1, 2]);
  });

  it('RN-10 the snippet is the first 200 characters of the chunk', () => {
    const content = `${'a'.repeat(150)}${'b'.repeat(150)}`;
    const result = expectAnswer(validateAnswer('Text [1].', [makeSource(1, { content })]));

    expect(result.citations[0]?.snippet).toBe(content.slice(0, 200));
    expect(result.citations[0]?.snippet).toHaveLength(200);
  });

  it('RN-10 a short chunk is returned whole as the snippet', () => {
    const result = expectAnswer(
      validateAnswer('Text [1].', [makeSource(1, { content: 'Short chunk.' })]),
    );

    expect(result.citations[0]?.snippet).toBe('Short chunk.');
  });

  it('RN-10 the snippet never ends in half of a surrogate pair', () => {
    const content = `a${'😀'.repeat(150)}`;
    const result = expectAnswer(validateAnswer('Text [1].', [makeSource(1, { content })]));

    expect(result.citations[0]?.snippet).toBe(`a${'😀'.repeat(99)}`);
  });

  it('RN-10 keeps a null source url in the citation', () => {
    const result = expectAnswer(validateAnswer('Text [2].', makeSources(2)));

    expect(result.citations[0]?.sourceUrl).toBeNull();
  });
});

describe('validateAnswer links', () => {
  it('RF-AI-07 a link not present in the sources is stripped to its label', () => {
    const result = expectAnswer(
      validateAnswer('See [our page](https://evil.test/x) for details [1].', makeSources(2)),
    );

    expect(result.text).toBe('See our page for details [1].');
  });

  it('RF-AI-07 a bare URL not present in the sources is removed', () => {
    const result = expectAnswer(
      validateAnswer('Visit https://evil.test/a now [1].', makeSources(2)),
    );

    expect(result.text).not.toContain('evil.test');
    expect(result.text).toContain('Visit');
    expect(result.text).toContain('now [1].');
  });

  it('RF-AI-07 a link present in the content of a source survives', () => {
    const sources = [
      makeSource(1, { content: 'Read https://docs.example.test/guide for more.' }),
      makeSource(2),
    ];
    const text = 'Open [the guide](https://docs.example.test/guide) [1].';

    expect(expectAnswer(validateAnswer(text, sources)).text).toBe(text);
  });

  it('RF-AI-07 a link present in the source url of a source survives', () => {
    const sources = [makeSource(1, { sourceUrl: 'https://example.test/pricing' })];
    const text = 'See [pricing](https://example.test/pricing) [1].';

    expect(expectAnswer(validateAnswer(text, sources)).text).toBe(text);
  });

  it('RF-AI-07 a bare URL present in a source survives, including before punctuation', () => {
    const sources = [makeSource(1, { content: 'Docs live at https://docs.example.test/guide.' })];
    const text = 'Docs: https://docs.example.test/guide. More [1].';

    expect(expectAnswer(validateAnswer(text, sources)).text).toBe(text);
  });

  it('RF-AI-07 a link written as markdown inside a source survives', () => {
    const sources = [makeSource(1, { content: 'Read [the guide](https://docs.example.test/g).' })];
    const text = 'Open https://docs.example.test/g [1].';

    expect(expectAnswer(validateAnswer(text, sources)).text).toBe(text);
  });

  it('RF-AI-07 only the exact URL of a source survives, not a longer or shorter one', () => {
    const sources = [makeSource(1, { content: 'See https://docs.example.test/guide today.' })];

    const longer = expectAnswer(
      validateAnswer('Open [it](https://docs.example.test/guide/admin) [1].', sources),
    );
    const shorter = expectAnswer(
      validateAnswer('Open https://docs.example.test/gui [1].', sources),
    );

    expect(longer.text).toBe('Open it [1].');
    expect(shorter.text).not.toContain('docs.example.test');
  });

  it('RF-AI-07 the scheme case does not hide a URL', () => {
    const result = expectAnswer(validateAnswer('Go to HTTPS://EVIL.TEST/a [1].', makeSources(1)));

    expect(result.text).not.toMatch(/evil\.test/i);
  });

  it('RF-AI-07 a javascript link is stripped to its label', () => {
    const result = expectAnswer(
      validateAnswer('Click [here](javascript:alert(1)) [1].', makeSources(1)),
    );

    expect(result.text).not.toContain('javascript');
    expect(result.text).toContain('Click here');
  });

  it('RF-AI-07 a disallowed image becomes its alt text without the image mark', () => {
    const result = expectAnswer(
      validateAnswer('Look ![the chart](https://evil.test/c.png) [1].', makeSources(1)),
    );

    expect(result.text).toBe('Look the chart [1].');
  });

  it('RF-AI-07 an allowed image survives', () => {
    const sources = [makeSource(1, { sourceUrl: 'https://example.test/c.png' })];
    const text = 'Look ![the chart](https://example.test/c.png) [1].';

    expect(expectAnswer(validateAnswer(text, sources)).text).toBe(text);
  });

  it('RF-AI-07 a URL used as the label of a disallowed link is removed', () => {
    const result = expectAnswer(
      validateAnswer('[https://evil.test](https://evil.test) [1]', makeSources(1)),
    );

    expect(result.text).not.toContain('evil.test');
  });

  it('RF-AI-07 a URL split around a stripped link is not reassembled', () => {
    const result = expectAnswer(
      validateAnswer('htt[ps://](https://evil.test)evil.test/a [1]', makeSources(1)),
    );

    expect(findUrlSpans(result.text)).toEqual([]);
  });

  it('RF-AI-07 a link whose URL is allowed only by another source survives', () => {
    const sources = [makeSource(1), makeSource(2, { sourceUrl: 'https://example.test/two' })];
    const text = 'Read [two](https://example.test/two) [1].';

    expect(expectAnswer(validateAnswer(text, sources)).text).toBe(text);
  });
});

describe('validateAnswer properties', () => {
  const fragmentArbitrary = fc.oneof(
    fc.string({ maxLength: 20 }),
    fc.constantFrom(
      '[1]',
      '[2]',
      '[3]',
      '[1, 2]',
      '[2,3,9]',
      '[0]',
      '[9]',
      '[99999999999999999999]',
      'NO_ANSWER',
      '[label](https://evil.test/a)',
      '![alt](https://evil.test/i.png)',
      'https://evil.test/b',
      'HTTP://EVIL.TEST',
      'htt',
      'ps://',
      '[',
      ']',
      '(',
      ')',
      '!',
      ' ',
      '\n',
    ),
  );
  const textArbitrary = fc
    .array(fragmentArbitrary, { maxLength: 30 })
    .map((fragments) => fragments.join(''));

  it('RN-10 never throws and every returned ordinal is within 1..k', () => {
    fc.assert(
      fc.property(textArbitrary, fc.integer({ min: 0, max: 8 }), (text, count) => {
        const result = validateAnswer(text, makeSources(count));
        if (result.kind === 'fallback') return;
        const ordinals = result.citations.map((citation) => citation.ordinal);
        expect(ordinals.length).toBeGreaterThan(0);
        expect(new Set(ordinals).size).toBe(ordinals.length);
        for (const ordinal of ordinals) {
          expect(ordinal).toBeGreaterThanOrEqual(1);
          expect(ordinal).toBeLessThanOrEqual(count);
        }
      }),
    );
  });

  it('RF-AI-07 an answer never keeps a URL when the sources contain none', () => {
    fc.assert(
      fc.property(textArbitrary, fc.integer({ min: 1, max: 8 }), (text, count) => {
        const result = validateAnswer(text, makeSources(count));
        if (result.kind === 'answer') expect(findUrlSpans(result.text)).toEqual([]);
      }),
    );
  });

  it('RN-10 never throws on arbitrary unicode text', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.integer({ min: 0, max: 8 }), (text, count) => {
        expect(() => validateAnswer(text, makeSources(count))).not.toThrow();
      }),
    );
  });
});
