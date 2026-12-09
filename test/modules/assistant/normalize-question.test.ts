import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalizeQuestion } from '../../../src/modules/assistant/normalize-question.js';

describe('RF-AI-11 normalizeQuestion', () => {
  it.each([
    ['accents are removed', 'Olá, Mundo!', 'ola mundo'],
    ['cedilla and tilde are removed', 'Informação sobre Ação', 'informacao sobre acao'],
    ['decomposed accents are removed', 'café', 'cafe'],
    ['case is folded', 'QUAL é O Preço', 'qual e o preco'],
    ['dotted capital I folds to i', 'İstanbul', 'istanbul'],
    ['punctuation is removed', 'e-mail: a@b.com?!', 'e mail a b com'],
    ['whitespace is collapsed and trimmed', '  Qual   é o   preço?  ', 'qual e o preco'],
    ['tabs and newlines are collapsed', 'a\n\tb\r\nc', 'a b c'],
    ['full-width characters fold under NFKC', 'ＦＵＬＬ　ｗｉｄｔｈ', 'full width'],
    ['ligatures fold under NFKC', 'ﬁle', 'file'],
    ['superscripts fold under NFKC', 'plan²', 'plan2'],
    ['roman numerals fold under NFKC', 'Ⅳ', 'iv'],
    ['emoji are removed', 'oi 😀 tudo bem', 'oi tudo bem'],
    ['digits are kept', 'Plano 2024, 10%', 'plano 2024 10'],
    ['non-latin letters are kept', '你好，世界', '你好 世界'],
    ['only punctuation gives an empty string', '?!... --', ''],
    ['empty input gives an empty string', '', ''],
  ])('%s', (_name, input, expected) => {
    expect(normalizeQuestion(input)).toBe(expected);
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        const once = normalizeQuestion(text);
        expect(normalizeQuestion(once)).toBe(once);
      }),
    );
  });

  it('never leaves leading, trailing or repeated spaces', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        const normalized = normalizeQuestion(text);
        expect(normalized).not.toMatch(/^ | $| {2}/);
      }),
    );
  });
});
