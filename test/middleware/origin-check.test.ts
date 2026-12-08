import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp, webOrigin } from '../fixtures/app.js';

const stateChangingMethods = ['post', 'put', 'patch', 'delete'] as const;
const evilOrigin = 'https://evil.example';

describe('origin check', () => {
  it('SEG-05 rejects a POST whose Origin differs from WEB_ORIGIN', async () => {
    const response = await request(buildTestApp())
      .post('/nope')
      .set('Origin', 'https://evil.example')
      .send({});

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      code: 'ORIGIN_NOT_ALLOWED',
      message: 'Request origin is not allowed.',
      details: {},
    });
  });

  it('SEG-05 rejects a POST with no Origin header', async () => {
    const response = await request(buildTestApp()).post('/nope').send({});

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it.each(stateChangingMethods)('SEG-05 rejects a %s from another origin', async (method) => {
    const response = await request(buildTestApp())[method]('/nope').set('Origin', evilOrigin);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('SEG-05 answers the rejection in pt when Accept-Language asks for it', async () => {
    const response = await request(buildTestApp())
      .post('/nope')
      .set('Accept-Language', 'pt-BR')
      .send({});

    expect(response.body).toMatchObject({
      code: 'ORIGIN_NOT_ALLOWED',
      message: 'Origem da requisição não permitida.',
    });
  });

  it.each(stateChangingMethods)('SEG-05 lets a %s from WEB_ORIGIN through', async (method) => {
    const response = await request(buildTestApp())[method]('/nope').set('Origin', webOrigin);

    expect(response.status).toBe(404);
  });

  it.each(['get', 'head'] as const)('SEG-05 lets a %s with no Origin through', async (method) => {
    const response = await request(buildTestApp())[method]('/nope');

    expect(response.status).toBe(404);
  });

  it('SEG-05 lets a preflight through the origin check', async () => {
    const response = await request(buildTestApp())
      .options('/nope')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });
});
