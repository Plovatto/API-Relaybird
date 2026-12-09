import { AppError } from './app-error.js';
import { messages } from './messages.js';
import { inspectZip } from './zip-inspect.js';

export type FileKind = 'pdf' | 'docx' | 'txt' | 'md';

export type FileRefusalReason =
  | 'unknown_signature'
  | 'invalid_zip'
  | 'not_docx'
  | 'too_many_entries'
  | 'uncompressed_too_large'
  | 'zip64'
  | 'encrypted'
  | 'invalid_text'
  | 'family_mismatch';

export type FileDetection =
  { ok: true; kind: FileKind; content: Uint8Array } | { ok: false; reason: FileRefusalReason };

const MEGABYTE = 1024 * 1024;

export const FILE_KIND_LIMITS: Readonly<Record<FileKind, number>> = {
  pdf: 10 * MEGABYTE,
  docx: 10 * MEGABYTE,
  txt: 2 * MEGABYTE,
  md: 2 * MEGABYTE,
};

export const DOCX_MAX_ENTRIES = 1000;
export const DOCX_MAX_UNCOMPRESSED_BYTES = 50 * MEGABYTE;

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ZIP_LOCAL_HEADER_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const UTF8_BOM = [0xef, 0xbb, 0xbf];
const DOCX_REQUIRED_ENTRIES = ['word/document.xml', '[Content_Types].xml'];
const MARKDOWN_EXTENSION = /\.(md|markdown)$/i;

const startsWith = (bytes: Uint8Array, prefix: readonly number[]): boolean =>
  bytes.byteLength >= prefix.length && prefix.every((value, index) => bytes[index] === value);

const refuse = (reason: FileRefusalReason): FileDetection => ({ ok: false, reason });

const detectDocx = (bytes: Uint8Array): FileDetection => {
  const inspection = inspectZip(bytes);

  if (!inspection.ok) {
    return refuse('invalid_zip');
  }

  if (inspection.zip64) {
    return refuse('zip64');
  }

  if (inspection.encrypted) {
    return refuse('encrypted');
  }

  if (inspection.entryCount > DOCX_MAX_ENTRIES) {
    return refuse('too_many_entries');
  }

  if (inspection.declaredUncompressedBytes > DOCX_MAX_UNCOMPRESSED_BYTES) {
    return refuse('uncompressed_too_large');
  }

  const names = new Set(inspection.entries.map((entry) => entry.name));

  if (!DOCX_REQUIRED_ENTRIES.every((name) => names.has(name))) {
    return refuse('not_docx');
  }

  return { ok: true, kind: 'docx', content: bytes };
};

const detectText = (bytes: Uint8Array, fileName: string): FileDetection => {
  const content = startsWith(bytes, UTF8_BOM) ? bytes.subarray(UTF8_BOM.length) : bytes;

  if (content.includes(0)) {
    return refuse('invalid_text');
  }

  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    return refuse('invalid_text');
  }

  return { ok: true, kind: MARKDOWN_EXTENSION.test(fileName) ? 'md' : 'txt', content };
};

export const detectFileKind = (bytes: Uint8Array, fileName: string): FileDetection => {
  if (startsWith(bytes, PDF_SIGNATURE)) {
    return { ok: true, kind: 'pdf', content: bytes };
  }

  if (startsWith(bytes, ZIP_LOCAL_HEADER_SIGNATURE)) {
    return detectDocx(bytes);
  }

  return detectText(bytes, fileName);
};

export const fileTypeNotAllowedError = (reason: FileRefusalReason): AppError =>
  new AppError(400, 'FILE_TYPE_NOT_ALLOWED', messages.FILE_TYPE_NOT_ALLOWED, { reason });

export const assertWithinKindLimit = (kind: FileKind, sizeBytes: number): void => {
  const limitBytes = FILE_KIND_LIMITS[kind];

  if (sizeBytes > limitBytes) {
    throw new AppError(400, 'DOCUMENT_TOO_LARGE', messages.DOCUMENT_TOO_LARGE, {
      kind,
      limitBytes,
    });
  }
};
