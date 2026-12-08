import { v7 as uuidv7 } from 'uuid';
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

export const docxFixture = (fileName = 'handbook.docx'): UploadFixture => ({
  content: uniqueDocx(),
  fileName,
});
