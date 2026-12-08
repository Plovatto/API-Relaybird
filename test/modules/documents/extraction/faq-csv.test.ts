import { describe, expect, it } from 'vitest';
import { ExtractionError } from '../../../../src/modules/documents/extraction/errors.js';
import { parseFaqCsv } from '../../../../src/modules/documents/extraction/faq-csv.js';

const encode = (text: string) => new TextEncoder().encode(text);

describe('faq csv parsing', () => {
  it('RF-DOC-03 parses question and answer columns', () => {
    const csv = '﻿ Answer ,id,QUESTION\n"Open daily.",1,"When are you open?"\n';

    expect(parseFaqCsv(encode(csv))).toEqual({
      pairs: [{ question: 'When are you open?', answer: 'Open daily.' }],
    });
  });

  it('RF-DOC-03 keeps quoted multiline cells and skips empty rows', () => {
    const csv =
      'question,answer\r\n"How to return?","Step one.\r\nStep two."\r\n\r\n,\r\n"Second?","Yes."\r\n';

    expect(parseFaqCsv(encode(csv))).toEqual({
      pairs: [
        { question: 'How to return?', answer: 'Step one.\nStep two.' },
        { question: 'Second?', answer: 'Yes.' },
      ],
    });
  });

  it('RF-DOC-03 reports a missing column', () => {
    expect(parseFaqCsv(encode('question,reply\nA?,B\n'))).toEqual({
      errors: [{ row: 1, column: 'answer', reason: 'missing_column' }],
      errorCount: 1,
    });
  });

  it('RF-DOC-03 rejects more than 1,000 rows', () => {
    const rows = Array.from(
      { length: 1001 },
      (_, index) => `Question ${String(index)}?,Answer ${String(index)}`,
    );

    expect(parseFaqCsv(encode(`question,answer\n${rows.join('\n')}\n`))).toEqual({
      errors: [{ row: 1, column: 'file', reason: 'too_many_rows' }],
      errorCount: 1,
    });
  });

  it('accepts exactly 1,000 rows', () => {
    const rows = Array.from(
      { length: 1000 },
      (_, index) => `Question ${String(index)}?,Answer ${String(index)}`,
    );

    const result = parseFaqCsv(encode(`question,answer\n${rows.join('\n')}\n`));

    expect('pairs' in result && result.pairs).toHaveLength(1000);
  });

  it('RF-DOC-03 reports a question of 301 and an answer of 3,001 characters with row numbers', () => {
    const csv = `question,answer\nOk?,Fine\n${'q'.repeat(301)},Fine\nOk?,${'a'.repeat(3001)}\n${'q'.repeat(300)},${'a'.repeat(3000)}\n`;

    expect(parseFaqCsv(encode(csv))).toEqual({
      errors: [
        { row: 3, column: 'question', reason: 'too_long' },
        { row: 4, column: 'answer', reason: 'too_long' },
      ],
      errorCount: 2,
    });
  });

  it('reports a row with only one cell filled', () => {
    expect(parseFaqCsv(encode('question,answer\nLonely?,\n,Orphan answer\n'))).toEqual({
      errors: [
        { row: 2, column: 'answer', reason: 'empty' },
        { row: 3, column: 'question', reason: 'empty' },
      ],
      errorCount: 2,
    });
  });

  it('RF-DOC-03 returns only the first 20 row errors and the total count', () => {
    const rows = Array.from({ length: 30 }, () => `${'q'.repeat(301)},Fine`);

    const result = parseFaqCsv(encode(`question,answer\n${rows.join('\n')}\n`));

    expect(result).toMatchObject({ errorCount: 30 });
    expect('errors' in result && result.errors).toHaveLength(20);
    expect('errors' in result && result.errors[19]).toEqual({
      row: 21,
      column: 'question',
      reason: 'too_long',
    });
  });

  it('reports a file with a header only', () => {
    expect(parseFaqCsv(encode('question,answer\n'))).toMatchObject({
      errors: [{ row: 1, column: 'file', reason: 'no_rows' }],
    });
  });

  it('reports malformed quoting', () => {
    expect(parseFaqCsv(encode('question,answer\n"unterminated,Fine\n'))).toMatchObject({
      errors: [{ row: 1, column: 'file', reason: 'malformed' }],
    });
  });

  it('refuses a file over 1 MB with DOCUMENT_TOO_LARGE', () => {
    expect(() => parseFaqCsv(new Uint8Array(1024 * 1024 + 1))).toThrow(ExtractionError);
  });
});
