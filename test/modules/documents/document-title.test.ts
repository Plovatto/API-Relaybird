import { describe, expect, it } from 'vitest';
import { documentTitleFrom } from '../../../src/modules/documents/document-title.js';

describe('documentTitleFrom', () => {
  it('RF-DOC-01 keeps the file name with its extension', () => {
    expect(documentTitleFrom('Delivery policy.pdf')).toBe('Delivery policy.pdf');
  });

  it('RF-DOC-01 drops directories written with either separator', () => {
    expect(documentTitleFrom('docs/legal/Terms.txt')).toBe('Terms.txt');
    expect(documentTitleFrom('C:\\Users\\ana\\Terms.txt')).toBe('Terms.txt');
  });

  it('RF-DOC-01 removes control characters and trims', () => {
    expect(documentTitleFrom('  Pri\u0000ce\tlist\n.md  ')).toBe('Pricelist.md');
  });

  it('RF-DOC-01 normalizes to NFC', () => {
    const decomposed = 'Cafe\u0301.txt';

    expect(documentTitleFrom(decomposed)).toBe('Caf\u00e9.txt');
  });

  it('RF-DOC-01 cuts the title at 200 characters without splitting an emoji', () => {
    const title = documentTitleFrom(`${'a'.repeat(199)}\u{1F600}\u{1F600}`);

    expect(Array.from(title)).toHaveLength(200);
    expect(title.endsWith('\u{1F600}')).toBe(true);
  });

  it('RF-DOC-01 falls back to Untitled when nothing is left', () => {
    expect(documentTitleFrom('')).toBe('Untitled');
    expect(documentTitleFrom('\u0000\u0001')).toBe('Untitled');
    expect(documentTitleFrom('folder/')).toBe('Untitled');
  });
});
