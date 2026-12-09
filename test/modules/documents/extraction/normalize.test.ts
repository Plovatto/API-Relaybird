import { describe, expect, it } from 'vitest';
import { ExtractionError } from '../../../../src/modules/documents/extraction/errors.js';
import {
  assertHasText,
  normalizeBlocks,
  normalizeText,
} from '../../../../src/modules/documents/extraction/normalize.js';

describe('text normalization', () => {
  it.each([
    ['converts CRLF and CR to LF', 'one\r\ntwo\rthree', 'one\ntwo\nthree'],
    ['collapses tabs and runs of spaces', 'a\t\t b   c', 'a b c'],
    ['removes zero-width characters', 'wo​rd﻿­s', 'words'],
    ['removes control characters but keeps newlines', 'a\u0000b\u0007c\nd', 'abc\nd'],
    ['composes to NFC', 'é', 'é'],
    ['keeps at most one blank line', 'a\n\n\n\n\nb', 'a\n\nb'],
    ['trims lines and the whole text', '  a  \n  b  \n\n', 'a\nb'],
  ])('%s', (_name, input, expected) => {
    expect(normalizeText(input)).toBe(expected);
  });

  it('drops empty blocks and flattens heading whitespace', () => {
    expect(
      normalizeBlocks([
        { kind: 'heading', level: 2, text: ' Title \n here ' },
        { kind: 'paragraph', text: '  ​ ' },
        { kind: 'paragraph', text: 'Body\t text' },
      ]),
    ).toEqual([
      { kind: 'heading', level: 2, text: 'Title here' },
      { kind: 'paragraph', text: 'Body text' },
    ]);
  });

  it('RF-DOC-08 fewer than 20 letters or digits means no text', () => {
    expect(() => {
      assertHasText([{ kind: 'paragraph', text: '... --- 123456789 abc ---' }]);
    }).toThrow(ExtractionError);
    expect(() => {
      assertHasText([{ kind: 'paragraph', text: 'exactly twenty letters' }]);
    }).not.toThrow();
  });

  it('counts letters of any script', () => {
    expect(() => {
      assertHasText([{ kind: 'paragraph', text: '日本語のテキストがここにあります。ありがとう' }]);
    }).not.toThrow();
  });
});
