import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { FakeLlmProvider } from '../src/llm/fake-provider.js';
import { validEnvSource } from './fixtures/env.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const buildApp = () =>
  createApp({
    env: parseEnv(validEnvSource()),
    logger: createLogger({ level: 'silent' }),
    llm: new FakeLlmProvider(),
  });

describe('app', () => {
  it('answers an unknown route with NOT_FOUND in en by default', async () => {
    const response = await request(buildApp()).get('/nope');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      code: 'NOT_FOUND',
      message: 'Resource not found.',
      details: {},
    });
  });

  it('answers an unknown route in pt when Accept-Language asks for it', async () => {
    const response = await request(buildApp()).get('/nope').set('Accept-Language', 'pt-BR');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Recurso não encontrado.',
    });
  });

  it('answers malformed JSON with VALIDATION_FAILED', async () => {
    const response = await request(buildApp())
      .post('/nope')
      .set('Origin', validEnvSource().WEB_ORIGIN as string)
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('sets a generated X-Request-Id and ignores an incoming one', async () => {
    const app = buildApp();

    const generated = await request(app).get('/nope');
    const incoming = await request(app).get('/nope').set('X-Request-Id', 'client-supplied-id');

    expect(generated.headers['x-request-id']).toMatch(uuidPattern);
    expect(incoming.headers['x-request-id']).toMatch(uuidPattern);
    expect(incoming.headers['x-request-id']).not.toBe('client-supplied-id');
  });

  it('does not expose X-Powered-By', async () => {
    const response = await request(buildApp()).get('/nope');

    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
