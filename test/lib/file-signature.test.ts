import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/app-error.js';
import {
  assertWithinKindLimit,
  detectFileKind,
  fileTypeNotAllowedError,
} from '../../src/lib/file-signature.js';
import { buildDocx, buildZip } from '../helpers/zip-bytes.js';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const pdfBytes = (): Uint8Array => encode('%PDF-1.7\n%%EOF');
const MEGABYTE = 1024 * 1024;

describe('file-signature', () => {
  describe('detectFileKind', () => {
    it('SEG-13 detects type by bytes, never by extension', () => {
      expect(detectFileKind(pdfBytes(), 'notes.txt')).toMatchObject({ ok: true, kind: 'pdf' });
      expect(detectFileKind(buildDocx(), 'report.pdf')).toMatchObject({
        ok: true,
        kind: 'docx',
      });

      const executable = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
      expect(detectFileKind(executable, 'invoice.pdf')).toEqual({
        ok: false,
        reason: 'invalid_text',
      });

      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
      expect(detectFileKind(png, 'photo.txt')).toMatchObject({ ok: false });
    });

    it('SEG-13 a ZIP without word/document.xml is not a DOCX', () => {
      const withoutBody = buildZip([{ name: '[Content_Types].xml', content: '<Types/>' }]);
      const withoutTypes = buildZip([{ name: 'word/document.xml', content: '<w/>' }]);

      expect(detectFileKind(withoutBody, 'a.docx')).toEqual({ ok: false, reason: 'not_docx' });
      expect(detectFileKind(withoutTypes, 'a.docx')).toEqual({ ok: false, reason: 'not_docx' });
    });

    it('SEG-13 refuses a DOCX whose entries declare more than 50 MB uncompressed', () => {
      const atLimit = buildDocx([{ name: 'big', declaredSize: 50 * MEGABYTE - 8 - 13 }]);
      const overLimit = buildDocx([{ name: 'big', declaredSize: 50 * MEGABYTE }]);

      expect(detectFileKind(atLimit, 'a.docx')).toMatchObject({ ok: true, kind: 'docx' });
      expect(detectFileKind(overLimit, 'a.docx')).toEqual({
        ok: false,
        reason: 'uncompressed_too_large',
      });
    });

    it('SEG-13 refuses a DOCX with more than 1,000 entries', () => {
      const filler = (count: number) =>
        Array.from({ length: count }, (_, index) => ({ name: `f${String(index)}` }));

      expect(detectFileKind(buildDocx(filler(998)), 'a.docx')).toMatchObject({ ok: true });
      expect(detectFileKind(buildDocx(filler(999)), 'a.docx')).toEqual({
        ok: false,
        reason: 'too_many_entries',
      });
    });

    it('SEG-13 refuses ZIP64 archives', () => {
      expect(detectFileKind(buildDocx([{ name: 'x', zip64Extra: true }]), 'a.docx')).toEqual({
        ok: false,
        reason: 'zip64',
      });
      expect(
        detectFileKind(
          buildZip([{ name: 'word/document.xml' }, { name: '[Content_Types].xml' }], {
            zip64Locator: true,
          }),
          'a.docx',
        ),
      ).toEqual({ ok: false, reason: 'zip64' });
    });

    it('SEG-13 refuses encrypted entries', () => {
      expect(detectFileKind(buildDocx([{ name: 'secret', flags: 1 }]), 'a.docx')).toEqual({
        ok: false,
        reason: 'encrypted',
      });
    });

    it('SEG-13 refuses a truncated central directory', () => {
      const truncatedDirectory = buildZip(
        [{ name: 'word/document.xml' }, { name: '[Content_Types].xml' }],
        { truncateDirectoryBy: 200 },
      );
      const cut = buildDocx().subarray(0, 60);

      expect(detectFileKind(truncatedDirectory, 'a.docx')).toEqual({
        ok: false,
        reason: 'invalid_zip',
      });
      expect(detectFileKind(cut, 'a.docx')).toEqual({ ok: false, reason: 'invalid_zip' });
    });

    it('SEG-13 refuses text that is not valid UTF-8', () => {
      const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);

      expect(detectFileKind(latin1, 'a.txt')).toEqual({ ok: false, reason: 'invalid_text' });
    });

    it('SEG-13 refuses text with a NUL byte', () => {
      expect(detectFileKind(new Uint8Array([0x61, 0x00, 0x62]), 'a.txt')).toEqual({
        ok: false,
        reason: 'invalid_text',
      });
    });

    it('accepts a UTF-8 BOM and strips it', () => {
      const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...encode('olá')]);
      const detection = detectFileKind(withBom, 'a.txt');

      expect(detection.ok && new TextDecoder().decode(detection.content)).toBe('olá');
      expect(detection).toMatchObject({ ok: true, kind: 'txt' });
    });

    it('accepts non-ASCII UTF-8 text', () => {
      expect(detectFileKind(encode('Ação — 你好 😀'), 'a.txt')).toMatchObject({
        ok: true,
        kind: 'txt',
      });
    });

    it('labels markdown by extension only after the bytes passed', () => {
      expect(detectFileKind(encode('# Title'), 'readme.md')).toMatchObject({ kind: 'md' });
      expect(detectFileKind(encode('# Title'), 'README.MARKDOWN')).toMatchObject({ kind: 'md' });
      expect(detectFileKind(encode('# Title'), 'readme.txt')).toMatchObject({ kind: 'txt' });
      expect(detectFileKind(encode('# Title'), 'readme')).toMatchObject({ kind: 'txt' });
      expect(detectFileKind(new Uint8Array([0xff, 0xfe]), 'readme.md')).toEqual({
        ok: false,
        reason: 'invalid_text',
      });
    });

    it('refuses a ZIP signature that is not a valid archive', () => {
      expect(detectFileKind(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), 'a.docx')).toEqual({
        ok: false,
        reason: 'invalid_zip',
      });
    });

    it('SEG-13 random bytes never throw and always return a kind or a refusal', () => {
      fc.assert(
        fc.property(fc.uint8Array({ maxLength: 4096 }), fc.string(), (bytes, fileName) => {
          const detection = detectFileKind(bytes, fileName);

          return detection.ok
            ? ['pdf', 'docx', 'txt', 'md'].includes(detection.kind)
            : detection.reason.length > 0;
        }),
      );
    });

    it('SEG-13 random bytes after a ZIP or PDF signature never throw', () => {
      const prefixes = [
        [0x50, 0x4b, 0x03, 0x04],
        [0x50, 0x4b, 0x05, 0x06],
        [0x25, 0x50, 0x44, 0x46, 0x2d],
      ];

      fc.assert(
        fc.property(
          fc.constantFrom(...prefixes),
          fc.uint8Array({ maxLength: 2048 }),
          (prefix, tail) => {
            const detection = detectFileKind(new Uint8Array([...prefix, ...tail]), 'a.docx');

            return typeof detection.ok === 'boolean';
          },
        ),
      );
    });
  });

  describe('assertWithinKindLimit', () => {
    const failure = (kind: Parameters<typeof assertWithinKindLimit>[0], size: number) => {
      try {
        assertWithinKindLimit(kind, size);
      } catch (error) {
        return error;
      }
      return undefined;
    };

    it('accepts a PDF of exactly 10 MB and refuses one byte more', () => {
      expect(failure('pdf', 10 * MEGABYTE)).toBeUndefined();
      expect(failure('pdf', 10 * MEGABYTE + 1)).toBeInstanceOf(AppError);
    });

    it('accepts a DOCX of exactly 10 MB and refuses one byte more', () => {
      expect(failure('docx', 10 * MEGABYTE)).toBeUndefined();
      expect(failure('docx', 10 * MEGABYTE + 1)).toMatchObject({ code: 'DOCUMENT_TOO_LARGE' });
    });

    it('refuses TXT and MD of 2 MB plus one byte', () => {
      for (const kind of ['txt', 'md'] as const) {
        expect(failure(kind, 2 * MEGABYTE)).toBeUndefined();
        expect(failure(kind, 2 * MEGABYTE + 1)).toMatchObject({
          status: 400,
          code: 'DOCUMENT_TOO_LARGE',
          details: { kind, limitBytes: 2 * MEGABYTE },
        });
      }
    });
  });

  describe('fileTypeNotAllowedError', () => {
    it('maps a refusal to a 400 FILE_TYPE_NOT_ALLOWED with both languages', () => {
      const error = fileTypeNotAllowedError('not_docx');

      expect(error).toMatchObject({
        status: 400,
        code: 'FILE_TYPE_NOT_ALLOWED',
        details: { reason: 'not_docx' },
      });
      expect(error.localizedMessage.pt.length).toBeGreaterThan(0);
      expect(error.localizedMessage.en.length).toBeGreaterThan(0);
    });
  });
});
