import { describe, expect, it } from 'vitest';
import { findUrlSpans, stripUnsafeLinks } from '../../../src/modules/assistant/sanitize-links.js';
import { validateAnswer } from '../../../src/modules/assistant/validation.js';

const NOTHING_ALLOWED: ReadonlySet<string> = new Set();
const SIZE = 200_000;

describe('findUrlSpans', () => {
  it('finds http and https URLs and trims trailing punctuation', () => {
    const text = 'a http://one.test/x, b https://two.test/y?z=1. c (https://three.test)';

    expect(findUrlSpans(text).map((span) => span.url)).toEqual([
      'http://one.test/x',
      'https://two.test/y?z=1',
      'https://three.test',
    ]);
  });

  it('reports the span offsets', () => {
    const [span] = findUrlSpans('go https://a.test/b now');

    expect(span).toEqual({ start: 3, end: 19, url: 'https://a.test/b' });
  });

  it('keeps a URL nested in a query string inside the outer span', () => {
    const spans = findUrlSpans('https://a.test/?next=https://b.test/c');

    expect(spans.map((span) => span.url)).toEqual(['https://a.test/?next=https://b.test/c']);
  });

  it('finds nothing in text without a scheme', () => {
    expect(findUrlSpans('www.example.test and ftp://example.test')).toEqual([]);
  });
});

describe('stripUnsafeLinks', () => {
  it('keeps text without links untouched', () => {
    expect(stripUnsafeLinks('Plain [1] text (really).', NOTHING_ALLOWED)).toBe(
      'Plain [1] text (really).',
    );
  });

  it('keeps brackets that are not links', () => {
    expect(stripUnsafeLinks('a [b] c (d) [e', NOTHING_ALLOWED)).toBe('a [b] c (d) [e');
  });

  it('strips a link with a title to its label', () => {
    expect(stripUnsafeLinks('[x](https://a.test "title") end', NOTHING_ALLOWED)).toBe('x end');
  });

  it('keeps a link with a title when its URL is allowed', () => {
    const allowed = new Set(['https://a.test']);
    const text = '[x](https://a.test "title") end';

    expect(stripUnsafeLinks(text, allowed)).toBe(text);
  });

  it('strips links that have an empty target', () => {
    expect(stripUnsafeLinks('[x]() end', NOTHING_ALLOWED)).toBe('x end');
  });
});

describe('SEG-16 link sanitizing runs in linear time', () => {
  it.each([
    ['open brackets', '['.repeat(SIZE)],
    ['close brackets', ']'.repeat(SIZE)],
    ['open parentheses', '('.repeat(SIZE)],
    ['labels without a target end', '[a]('.repeat(SIZE / 4)],
    ['labels without a closing bracket', '[a'.repeat(SIZE / 2)],
    ['image marks', '!'.repeat(SIZE)],
    ['image marks before an open bracket', `${'!'.repeat(SIZE)}[`],
    ['schemes without a host', 'https://'.repeat(SIZE / 8)],
    ['schemes split by spaces', 'https:// '.repeat(SIZE / 9)],
    ['many short links', '[a](b)'.repeat(SIZE / 6)],
  ])('%s', (_name, text) => {
    expect(() => stripUnsafeLinks(text, NOTHING_ALLOWED)).not.toThrow();
  });

  it('validates a huge hostile answer without throwing', () => {
    const text = `${'[a]('.repeat(SIZE / 4)}) [1]`;

    expect(validateAnswer(text, []).kind).toBe('fallback');
  });
});
