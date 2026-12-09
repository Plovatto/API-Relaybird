import { describe, expect, it } from 'vitest';
import { ExtractionError } from '../../../../src/modules/documents/extraction/errors.js';
import { extract } from '../../../../src/modules/documents/extraction/extract.js';
import { buildPdf } from '../../../helpers/document-files.js';

const failureCode = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ExtractionError);
  return error instanceof ExtractionError ? error.code : null;
};

describe('pdf extraction', () => {
  it('RF-DOC-06 extracts paragraphs from a text PDF', async () => {
    const pdf = buildPdf([
      ['Refunds are issued within fourteen days.', 'Contact support to start a refund.'],
      ['Shipping takes three business days.'],
    ]);

    const result = await extract('pdf', pdf);

    expect(result).toHaveProperty('blocks');
    const text = 'blocks' in result ? result.blocks.map((block) => block.text).join(' ') : '';
    expect(text).toContain('Refunds are issued within fourteen days.');
    expect(text).toContain('Shipping takes three business days.');
  });

  it('RF-DOC-08 a password-protected PDF fails with DOCUMENT_ENCRYPTED', async () => {
    const pdf = buildPdf([['Secret content that nobody can read.']], { encrypted: true });

    expect(await failureCode(extract('pdf', pdf))).toBe('DOCUMENT_ENCRYPTED');
  });

  it('RF-DOC-08 a PDF over 200 pages fails with DOCUMENT_TOO_LARGE', async () => {
    const pdf = buildPdf(
      Array.from({ length: 201 }, (_, index) => [`Page number ${String(index + 1)}`]),
    );

    expect(await failureCode(extract('pdf', pdf))).toBe('DOCUMENT_TOO_LARGE');
  });

  it('RF-DOC-08 a scanned PDF without text fails with DOCUMENT_NO_TEXT', async () => {
    const pdf = buildPdf([[], []]);

    expect(await failureCode(extract('pdf', pdf))).toBe('DOCUMENT_NO_TEXT');
  });

  it('a file that is not a PDF fails with PROCESSING_FAILED', async () => {
    const bytes = new TextEncoder().encode('this is not a pdf at all');

    expect(await failureCode(extract('pdf', bytes))).toBe('PROCESSING_FAILED');
  });
});
