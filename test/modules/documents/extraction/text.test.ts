import { describe, expect, it } from 'vitest';
import { extractPlainText } from '../../../../src/modules/documents/extraction/text.js';

const encode = (text: string) => new TextEncoder().encode(text);

describe('plain text extraction', () => {
  it('splits txt into paragraphs on blank lines', () => {
    const blocks = extractPlainText(
      encode('First paragraph here.\r\n\r\n\r\nSecond paragraph\r\nwraps lines.\r\n'),
      false,
    );

    expect(blocks).toEqual([
      { kind: 'paragraph', text: 'First paragraph here.' },
      { kind: 'paragraph', text: 'Second paragraph\nwraps lines.' },
    ]);
  });

  it('turns markdown headings into heading blocks', () => {
    const blocks = extractPlainText(
      encode(
        '# Guide\n\nIntro text for the guide.\n\n### Setup ###\nInstall the application first.\n\n#hashtag is not a heading',
      ),
      true,
    );

    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: 'Guide' },
      { kind: 'paragraph', text: 'Intro text for the guide.' },
      { kind: 'heading', level: 3, text: 'Setup' },
      { kind: 'paragraph', text: 'Install the application first.' },
      { kind: 'paragraph', text: '#hashtag is not a heading' },
    ]);
  });

  it('keeps hash lines of a txt file as plain text', () => {
    expect(extractPlainText(encode('# Not a heading'), false)).toEqual([
      { kind: 'paragraph', text: '# Not a heading' },
    ]);
  });
});
