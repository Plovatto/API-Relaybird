import { v7 as uuidv7 } from 'uuid';
import { DOCX_MAX_UNCOMPRESSED_BYTES } from '../../src/lib/file-signature.js';
import { buildDocx as buildReadableDocx, buildPdf } from './document-files.js';
import { buildDocx } from './zip-bytes.js';

export interface UploadFixture {
  content: Buffer;
  fileName: string;
  contentType?: string;
}

export const uniquePdf = (): Buffer => Buffer.from(`%PDF-1.4\n% ${uuidv7()}\n%%EOF\n`);

export const uniqueText = (label = 'Delivery policy'): Buffer =>
  Buffer.from(`${label} ${uuidv7()}\n`);

export const uniqueDocx = (): Buffer =>
  Buffer.from(buildDocx([{ name: 'unique.txt', content: uuidv7() }]));

export const pdfFixture = (fileName = 'policy.pdf'): UploadFixture => ({
  content: uniquePdf(),
  fileName,
});

export const textFixture = (fileName = 'notes.txt'): UploadFixture => ({
  content: uniqueText(),
  fileName,
});

export const docxBombFixture = (fileName = 'bomb.docx'): UploadFixture => ({
  content: Buffer.from(buildDocx([{ name: 'big', declaredSize: DOCX_MAX_UNCOMPRESSED_BYTES }])),
  fileName,
});

export const renamedBinaryFixture = (fileName = 'program.pdf'): UploadFixture => ({
  content: Buffer.from([0x4d, 0x5a, 0x00, 0x01, 0x02]),
  fileName,
  contentType: 'application/pdf',
});

export const readablePdfFixture = (text: string, fileName = 'policy.pdf'): UploadFixture => ({
  content: Buffer.from(buildPdf([[text]])),
  fileName,
});

export const encryptedPdfFixture = (fileName = 'locked.pdf'): UploadFixture => ({
  content: Buffer.from(buildPdf([['Secret content that nobody can read.']], { encrypted: true })),
  fileName,
});

export const readableDocxFixture = (text: string, fileName = 'handbook.docx'): UploadFixture => ({
  content: Buffer.from(buildReadableDocx([{ kind: 'paragraph', text }])),
  fileName,
});

export const faqCsvFixture = (fileName = 'faq.csv', rowCount = 2): UploadFixture => {
  const marker = uuidv7();
  const rows = Array.from(
    { length: rowCount },
    (_, index) => `What is item ${String(index)} ${marker}?,Answer ${String(index)}`,
  );
  return { content: Buffer.from(['question,answer', ...rows].join('\n')), fileName };
};

export const docxFixture = (fileName = 'handbook.docx'): UploadFixture => ({
  content: uniqueDocx(),
  fileName,
});
