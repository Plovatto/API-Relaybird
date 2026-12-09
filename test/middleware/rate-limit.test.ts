import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { GLOBAL_RATE_LIMIT } from '../../src/config/limits.js';
import { buildTestApp } from '../fixtures/app.js';

const tightLimit = { windowMs: 60_000, limit: 2 };

describe('rate limit', () => {
  it('SEG-16 defaults to 300 requests per minute per IP', () => {
    expect(GLOBAL_RATE_LIMIT).toEqual({ windowMs: 60_000, limit: 300 });
  });

  it('SEG-16 returns 429 RATE_LIMITED with Retry-After once the limit is spent', async () => {
    const app = buildTestApp({ rateLimit: tightLimit });

    await request(app).get('/nope');
    await request(app).get('/nope');
    const response = await request(app).get('/nope');

    expect(response.status).toBe(429);
    expect(response.body).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again shortly.',
      details: {},
    });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('SEG-16 GLOBAL_RATE_LIMIT_PER_MINUTE sets the per-IP limit', async () => {
    const app = buildTestApp({}, { GLOBAL_RATE_LIMIT_PER_MINUTE: '1' });

    await request(app).get('/nope');
    const response = await request(app).get('/nope');

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('SEG-16 answers the 429 in pt when Accept-Language asks for it', async () => {
    const app = buildTestApp({ rateLimit: { ...tightLimit, limit: 1 } });

    await request(app).get('/nope');
    const response = await request(app).get('/nope').set('Accept-Language', 'pt-BR');

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({
      code: 'RATE_LIMITED',
      message: 'Muitas requisições. Tente novamente em instantes.',
    });
  });

  it('SEG-16 sends the standard RateLimit headers and no legacy ones', async () => {
    const response = await request(buildTestApp({ rateLimit: tightLimit })).get('/nope');

    expect(response.headers['ratelimit']).toBeDefined();
    expect(response.headers['ratelimit-policy']).toBeDefined();
    expect(response.headers['x-ratelimit-limit']).toBeUndefined();
  });

  it('SEG-16 keeps the counter per app instance', async () => {
    const rateLimit = { ...tightLimit, limit: 1 };

    await request(buildTestApp({ rateLimit })).get('/nope');
    const response = await request(buildTestApp({ rateLimit })).get('/nope');

    expect(response.status).toBe(404);
  });
});
