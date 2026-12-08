import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpLogger, createLogger } from '../../src/config/logger.js';
import { AppError } from '../../src/lib/app-error.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler.js';

const buildApp = () => {
  const app = express();
  app.use(createHttpLogger(createLogger({ level: 'silent' })));
  app.get('/app-error', () => {
    throw new AppError(
      409,
      'CONFLICT',
      { pt: 'Conflito encontrado.', en: 'Conflict found.' },
      { field: 'email' },
    );
  });
  app.get('/zod-error', () => {
    z.object({ user: z.object({ name: z.string() }) }).parse({ user: {} });
  });
  app.get('/plain-error', () => {
    throw new Error('database password leaked here');
  });
  app.post('/limited', express.json({ limit: '1kb' }), (_req, res) => {
    res.status(204).end();
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

describe('error handler', () => {
  it('serializes an AppError in the requested locale', async () => {
    const app = buildApp();

    const pt = await request(app).get('/app-error').set('Accept-Language', 'pt-BR');
    const en = await request(app).get('/app-error').set('Accept-Language', 'en-US');

    expect(pt.status).toBe(409);
    expect(pt.body).toEqual({
      code: 'CONFLICT',
      message: 'Conflito encontrado.',
      details: { field: 'email' },
    });
    expect(en.body).toEqual({
      code: 'CONFLICT',
      message: 'Conflict found.',
      details: { field: 'email' },
    });
  });

  it('maps a ZodError to VALIDATION_FAILED with fields by dotted path', async () => {
    const response = await request(buildApp()).get('/zod-error').set('Accept-Language', 'pt');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Os dados enviados são inválidos.',
    });
    const body = response.body as { details: { fields: Record<string, string[]> } };
    expect(Object.keys(body.details.fields)).toEqual(['user.name']);
  });

  it('INTERNAL_ERROR hides the stack and the original message', async () => {
    const response = await request(buildApp()).get('/plain-error');
    const body = response.body as {
      code: string;
      message: string;
      details: { requestId: string };
    };

    expect(response.status).toBe(500);
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(body.message).toBe('An internal error occurred. Please try again later.');
    expect(body.details.requestId).toBe(response.headers['x-request-id']);
    expect(response.text).not.toContain('leaked');
    expect(response.text).not.toContain('stack');
    expect(response.text).not.toContain('error-handler');
  });

  it('maps an oversized body to PAYLOAD_TOO_LARGE in the requested locale', async () => {
    const app = buildApp();
    const body = { filler: 'x'.repeat(2048) };

    const en = await request(app).post('/limited').send(body);
    const pt = await request(app).post('/limited').set('Accept-Language', 'pt-BR').send(body);

    expect(en.status).toBe(413);
    expect(en.body).toEqual({
      code: 'PAYLOAD_TOO_LARGE',
      message: 'The request body exceeds the maximum allowed size.',
      details: {},
    });
    expect(pt.status).toBe(413);
    expect(pt.body).toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      message: 'O corpo da requisição excede o tamanho máximo permitido.',
    });
  });

  it('answers unknown routes with NOT_FOUND', async () => {
    const response = await request(buildApp()).get('/missing');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND', message: 'Resource not found.' });
  });
});
