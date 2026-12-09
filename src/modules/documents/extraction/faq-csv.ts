import { parse } from 'csv-parse/sync';
import { FAQ_CSV_LIMITS, FAQ_LIMITS } from '../../../config/documents.js';
import { ExtractionError } from './errors.js';
import { normalizeText } from './normalize.js';
import { decodeUtf8 } from './text.js';

export interface FaqPair {
  question: string;
  answer: string;
}

export type FaqRowErrorReason =
  'missing_column' | 'empty' | 'too_long' | 'too_many_rows' | 'no_rows' | 'malformed';

export interface FaqRowError {
  row: number;
  column: 'question' | 'answer' | 'file';
  reason: FaqRowErrorReason;
}

export type FaqCsvResult = { pairs: FaqPair[] } | { errors: FaqRowError[]; errorCount: number };

const HEADER_ROW = 1;
const QUESTION = 'question';
const ANSWER = 'answer';

const failWith = (errors: FaqRowError[]): FaqCsvResult => ({
  errors: errors.slice(0, FAQ_CSV_LIMITS.maxReportedRows),
  errorCount: errors.length,
});

const readRecords = (bytes: Uint8Array): string[][] | null => {
  try {
    return parse(decodeUtf8(bytes), {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
  } catch {
    return null;
  }
};

const validateCell = (
  value: string,
  column: 'question' | 'answer',
  maxLength: number,
  row: number,
): FaqRowError | null => {
  if (value === '') return { row, column, reason: 'empty' };
  if (value.length > maxLength) return { row, column, reason: 'too_long' };
  return null;
};

export const parseFaqCsv = (bytes: Uint8Array): FaqCsvResult => {
  if (bytes.length > FAQ_CSV_LIMITS.maxBytes) {
    throw new ExtractionError('DOCUMENT_TOO_LARGE');
  }
  const records = readRecords(bytes);
  if (!records) return failWith([{ row: HEADER_ROW, column: 'file', reason: 'malformed' }]);

  const header = (records[0] ?? []).map((cell) => cell.trim().toLowerCase());
  const questionIndex = header.indexOf(QUESTION);
  const answerIndex = header.indexOf(ANSWER);
  const missing: FaqRowError[] = [];
  if (questionIndex < 0)
    missing.push({ row: HEADER_ROW, column: 'question', reason: 'missing_column' });
  if (answerIndex < 0)
    missing.push({ row: HEADER_ROW, column: 'answer', reason: 'missing_column' });
  if (missing.length > 0) return failWith(missing);

  const rows = records
    .slice(1)
    .map((record, index) => ({
      row: index + HEADER_ROW + 1,
      question: normalizeText(record[questionIndex] ?? ''),
      answer: normalizeText(record[answerIndex] ?? ''),
    }))
    .filter((entry) => entry.question !== '' || entry.answer !== '');

  if (rows.length === 0) return failWith([{ row: HEADER_ROW, column: 'file', reason: 'no_rows' }]);
  if (rows.length > FAQ_CSV_LIMITS.maxRows) {
    return failWith([{ row: HEADER_ROW, column: 'file', reason: 'too_many_rows' }]);
  }

  const errors = rows.flatMap((entry) =>
    [
      validateCell(entry.question, 'question', FAQ_LIMITS.questionMaxLength, entry.row),
      validateCell(entry.answer, 'answer', FAQ_LIMITS.answerMaxLength, entry.row),
    ].filter((error) => error !== null),
  );
  if (errors.length > 0) return failWith(errors);

  return { pairs: rows.map(({ question, answer }) => ({ question, answer })) };
};
