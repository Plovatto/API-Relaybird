import busboy from 'busboy';
import type { Request } from 'express';
import { AppError } from './app-error.js';
import { messages } from './messages.js';
import { Semaphore } from './semaphore.js';

export const UPLOAD_FILE_FIELD = 'file';

export interface UploadedFile {
  fileName: string;
  content: Buffer;
}

export type UploadReader = (req: Request, maxBytes: number) => Promise<UploadedFile>;

const invalidUpload = (reason: string): AppError =>
  new AppError(400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED, {
    fields: { [UPLOAD_FILE_FIELD]: [reason] },
  });

const tooLarge = (maxBytes: number): AppError =>
  new AppError(400, 'DOCUMENT_TOO_LARGE', messages.DOCUMENT_TOO_LARGE, { limitBytes: maxBytes });

const openParser = (req: Request, maxBytes: number): busboy.Busboy | undefined => {
  try {
    return busboy({
      headers: req.headers,
      defParamCharset: 'utf8',
      limits: { files: 1, fields: 0, fileSize: maxBytes + 1 },
    });
  } catch {
    return undefined;
  }
};

export const readUploadedFile = (req: Request, maxBytes: number): Promise<UploadedFile> =>
  new Promise((resolve, reject) => {
    const parser = openParser(req, maxBytes);
    if (!parser) {
      reject(invalidUpload('a multipart/form-data body with one file part is required'));
      return;
    }

    let settled = false;
    let received: UploadedFile | undefined;

    const fail = (error: AppError): void => {
      if (settled) return;
      settled = true;
      req.unpipe(parser);
      reject(error);
    };

    parser.on('file', (name, stream, info) => {
      if (name !== UPLOAD_FILE_FIELD) {
        fail(invalidUpload(`the file part must be named ${UPLOAD_FILE_FIELD}`));
        return;
      }
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => {
        if (!settled) chunks.push(chunk);
      });
      stream.on('limit', () => {
        fail(tooLarge(maxBytes));
      });
      stream.on('error', () => {
        fail(invalidUpload('the file part is incomplete'));
      });
      stream.on('end', () => {
        if (!stream.truncated) {
          received = { fileName: info.filename ?? '', content: Buffer.concat(chunks) };
        }
      });
    });
    parser.on('fieldsLimit', () => {
      fail(invalidUpload('only the file part is accepted'));
    });
    parser.on('filesLimit', () => {
      fail(invalidUpload('only one file per upload is accepted'));
    });
    parser.on('error', () => {
      fail(invalidUpload('the multipart body is malformed'));
    });
    parser.on('close', () => {
      if (settled) return;
      settled = true;
      if (received) {
        resolve(received);
        return;
      }
      reject(invalidUpload(`a file part named ${UPLOAD_FILE_FIELD} is required`));
    });
    req.on('error', () => {
      fail(invalidUpload('the request body could not be read'));
    });
    req.on('close', () => {
      if (!req.complete) fail(invalidUpload('the request body ended early'));
    });
    req.pipe(parser);
  });

export const createUploadReader = (slots: number): UploadReader => {
  const bodies = new Semaphore(slots);
  return (req, maxBytes) => bodies.run(() => readUploadedFile(req, maxBytes));
};
