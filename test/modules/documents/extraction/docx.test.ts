import { describe, expect, it } from 'vitest';
import { ExtractionError } from '../../../../src/modules/documents/extraction/errors.js';
import { extract } from '../../../../src/modules/documents/extraction/extract.js';
import { buildDocx } from '../../../helpers/document-files.js';

describe('docx extraction', () => {
  it('keeps heading levels, list items and table rows', async () => {
    const docx = buildDocx([
      { kind: 'heading', level: 1, text: 'Shipping policy' },
      { kind: 'paragraph', text: 'We ship every weekday from our warehouse.' },
      { kind: 'heading', level: 2, text: 'Options' },
      { kind: 'bullet', text: 'Standard delivery in three days' },
      { kind: 'bullet', text: 'Express delivery next day' },
      {
        kind: 'table',
        rows: [
          ['Plan', 'Price'],
          ['Basic', '10 dollars'],
        ],
      },
    ]);

    const result = await extract('docx', docx);

    expect(result).toEqual({
      blocks: [
        { kind: 'heading', level: 1, text: 'Shipping policy' },
        { kind: 'paragraph', text: 'We ship every weekday from our warehouse.' },
        { kind: 'heading', level: 2, text: 'Options' },
        { kind: 'paragraph', text: '- Standard delivery in three days' },
        { kind: 'paragraph', text: '- Express delivery next day' },
        { kind: 'paragraph', text: 'Plan | Price' },
        { kind: 'paragraph', text: 'Basic | 10 dollars' },
      ],
    });
  });

  it('a corrupt DOCX fails with PROCESSING_FAILED', async () => {
    const error = await extract('docx', new Uint8Array([1, 2, 3])).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ExtractionError);
    expect(error).toMatchObject({ code: 'PROCESSING_FAILED' });
  });
});
