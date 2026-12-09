import { v7 as uuidv7 } from 'uuid';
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
