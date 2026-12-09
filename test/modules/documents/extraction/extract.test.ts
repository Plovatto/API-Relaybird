import { describe, expect, it } from 'vitest';
import { extract } from '../../../../src/modules/documents/extraction/extract.js';

const encode = (text: string) => new TextEncoder().encode(text);

describe('extraction dispatch', () => {
  it('RF-DOC-08 a text file with almost no letters fails with DOCUMENT_NO_TEXT', async () => {
    await expect(extract('txt', encode('--- ... 123 ---'))).rejects.toMatchObject({
      code: 'DOCUMENT_NO_TEXT',
    });
  });

  it('returns normalized blocks for txt and md', async () => {
    expect(await extract('txt', encode('Plain\tspaced   text that is long enough.'))).toEqual({
      blocks: [{ kind: 'paragraph', text: 'Plain spaced text that is long enough.' }],
    });
    expect(
      await extract('md', encode('# Title\n\nBody text that is long enough to count.')),
    ).toEqual({
      blocks: [
        { kind: 'heading', level: 1, text: 'Title' },
        { kind: 'paragraph', text: 'Body text that is long enough to count.' },
      ],
    });
  });

  it('RF-DOC-03 returns FAQ pairs for csv', async () => {
    expect(await extract('csv', encode('question,answer\nA?,B\n'))).toEqual({
      pairs: [{ question: 'A?', answer: 'B' }],
    });
  });
});
