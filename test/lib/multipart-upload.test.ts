import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createUploadReader } from '../../src/lib/multipart-upload.js';
import { errorHandler } from '../../src/middleware/error-handler.js';

const MAX_BYTES = 100;

const buildApp = (slots = 2) => {
  const readUpload = createUploadReader(slots);
  const app = express();
  app.post('/upload', async (req, res) => {
    const file = await readUpload(req, MAX_BYTES);
    res.json({ fileName: file.fileName, text: file.content.toString('utf8') });
  });
  app.use(errorHandler);
  return app;
};

const post = (app: express.Express) => request(app).post('/upload');

describe('multipart upload reader', () => {
  it('SEG-16 reads the single file part with its name and bytes', async () => {
    const response = await post(buildApp()).attach('file', Buffer.from('hello'), 'notes.txt');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ fileName: 'notes.txt', text: 'hello' });
  });

  it('SEG-16 keeps a UTF-8 file name intact', async () => {
    const response = await post(buildApp()).attach(
      'file',
      Buffer.from('oi'),
      'política de entrega.txt',
    );

    expect(response.body).toMatchObject({ fileName: 'política de entrega.txt' });
  });

  it('SEG-16 accepts a file of exactly the limit', async () => {
    const response = await post(buildApp()).attach('file', Buffer.alloc(MAX_BYTES, 0x61), 'a.txt');

    expect(response.status).toBe(200);
  });

  it('SEG-16 cuts a file one byte over the limit with DOCUMENT_TOO_LARGE', async () => {
    const response = await post(buildApp()).attach(
      'file',
      Buffer.alloc(MAX_BYTES + 1, 0x61),
      'a.txt',
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'DOCUMENT_TOO_LARGE',
      details: { limitBytes: MAX_BYTES },
    });
  });

  it('SEG-16 refuses a second file, an extra field and a wrongly named part', async () => {
    const app = buildApp();

    const twoFiles = await post(app)
      .attach('file', Buffer.from('a'), 'a.txt')
      .attach('file', Buffer.from('b'), 'b.txt');
    const extraField = await post(app).attach('file', Buffer.from('a'), 'a.txt').field('note', 'x');
    const wrongName = await post(app).attach('document', Buffer.from('a'), 'a.txt');

    for (const response of [twoFiles, extraField, wrongName]) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });

  it('SEG-16 refuses a body without a file part and a body that is not multipart', async () => {
    const app = buildApp();

    const noFile = await post(app).field('note', 'x');
    const json = await post(app).send({ file: 'x' });

    expect(noFile.status).toBe(400);
    expect(json.status).toBe(400);
    expect(json.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-16 serves queued uploads when every slot is busy', async () => {
    const app = buildApp(1);

    const responses = await Promise.all(
      ['a', 'b', 'c'].map((text) => post(app).attach('file', Buffer.from(text), `${text}.txt`)),
    );

    expect(responses.map((response): unknown => response.body)).toEqual([
      { fileName: 'a.txt', text: 'a' },
      { fileName: 'b.txt', text: 'b' },
      { fileName: 'c.txt', text: 'c' },
    ]);
  });
});
