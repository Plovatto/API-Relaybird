import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp, webOrigin } from '../fixtures/app.js';

describe('cors', () => {
  it('SEG-05 allows the web origin with credentials on a preflight', async () => {
    const response = await request(buildTestApp())
      .options('/nope')
      .set('Origin', webOrigin)
      .set('Access-Control-Request-Method', 'POST');

    expect(response.headers['access-control-allow-origin']).toBe(webOrigin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('SEG-05 gives a preflight from another origin no allow header', async () => {
    const response = await request(buildTestApp())
      .options('/nope')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('SEG-05 gives a simple request from another origin no allow header', async () => {
    const response = await request(buildTestApp())
      .get('/nope')
      .set('Origin', 'https://evil.example');

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
