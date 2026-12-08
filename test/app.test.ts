import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp, webOrigin } from './fixtures/app.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('app', () => {
  it('answers an unknown route with NOT_FOUND in en by default', async () => {
    const response = await request(buildTestApp()).get('/nope');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      code: 'NOT_FOUND',
      message: 'Resource not found.',
      details: {},
    });
  });

  it('answers an unknown route in pt when Accept-Language asks for it', async () => {
    const response = await request(buildTestApp()).get('/nope').set('Accept-Language', 'pt-BR');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Recurso não encontrado.',
    });
  });

  it('answers malformed JSON with VALIDATION_FAILED', async () => {
    const response = await request(buildTestApp())
      .post('/nope')
      .set('Origin', webOrigin)
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('sets a generated X-Request-Id and ignores an incoming one', async () => {
    const app = buildTestApp();

    const generated = await request(app).get('/nope');
    const incoming = await request(app).get('/nope').set('X-Request-Id', 'client-supplied-id');

    expect(generated.headers['x-request-id']).toMatch(uuidPattern);
    expect(incoming.headers['x-request-id']).toMatch(uuidPattern);
    expect(incoming.headers['x-request-id']).not.toBe('client-supplied-id');
  });

  it('does not expose X-Powered-By', async () => {
    const response = await request(buildTestApp()).get('/nope');

    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
