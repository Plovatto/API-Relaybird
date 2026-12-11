import express from 'express';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import { jobs, platformUsage } from '../../../src/database/schema/index.js';
import { errorHandler } from '../../../src/middleware/error-handler.js';
import { createMetricsRouter } from '../../../src/modules/metrics/metrics.routes.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { validEnvSource } from '../../fixtures/env.js';
import { captureLines } from '../../helpers/log-capture.js';

const token = validEnvSource().METRICS_TOKEN as string;
const bearer = `Bearer ${token}`;

const hoursAgo = (hours: number): Date => new Date(Date.now() - hours * 3_600_000);

const collectKeys = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(collectKeys);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => [key, ...collectKeys(child)]);
};

const insertJob = (type: string, status: 'queued' | 'running' | 'done' | 'failed', at: Date) =>
  sharedDb()
    .insert(jobs)
    .values({ id: uuidv7(), type, payload: {}, status, createdAt: at, updatedAt: at });

describe('internal metrics endpoint', () => {
  it('RNF-12 the metrics endpoint answers job, AI, HTTP and socket counters with the token', async () => {
    await insertJob('ingest', 'queued', hoursAgo(1));
    await insertJob('ingest', 'queued', hoursAgo(0.5));
    await insertJob('ingest', 'running', hoursAgo(0.1));
    await insertJob('export', 'failed', hoursAgo(2));
    await insertJob('export', 'failed', hoursAgo(30));
    await insertJob('export', 'done', hoursAgo(3));
    await sharedDb()
      .insert(platformUsage)
      .values({ day: new Date().toISOString().slice(0, 10), llmCalls: 7, embedCalls: 9 });
    const app = buildTestApp();
    await request(app).get('/nope');

    const response = await request(app).get('/internal/metrics').set('Authorization', bearer);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      process: {
        rssBytes: expect.any(Number) as number,
        heapUsedBytes: expect.any(Number) as number,
      },
      http: { requests: 1, responses4xx: 1, responses5xx: 0 },
      jobs: {
        queued: 2,
        running: 1,
        doneLast24h: 1,
        failedLast24h: 1,
        byType: {
          ingest: { queued: 2, failedLast24h: 0 },
          export: { queued: 0, failedLast24h: 1 },
        },
      },
      ai: {
        llmCalls: 7,
        embedCalls: 9,
        llmLimit: expect.any(Number) as number,
        embedLimit: expect.any(Number) as number,
      },
      sockets: { staff: 0, visitor: 0 },
      retention: null,
    });
    const body = response.body as { jobs: { oldestQueuedAgeSeconds: number } };
    expect(body.jobs.oldestQueuedAgeSeconds).toBeGreaterThanOrEqual(3599);
  });

  it('SEG-16 a missing token and a wrong token get the same 401 body', async () => {
    const app = buildTestApp();

    const missing = await request(app).get('/internal/metrics');
    const wrong = await request(app).get('/internal/metrics').set('Authorization', 'Bearer nope');
    const wrongScheme = await request(app).get('/internal/metrics').set('Authorization', token);

    expect(missing.status).toBe(401);
    expect(missing.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(missing.body);
    expect(wrongScheme.body).toEqual(missing.body);
  });

  it('SEG-17 the 21st call in a minute answers RATE_LIMITED', async () => {
    const app = buildTestApp();

    for (let call = 0; call < 20; call += 1) {
      const response = await request(app).get('/internal/metrics').set('Authorization', bearer);
      expect(response.status).toBe(200);
    }
    const limited = await request(app).get('/internal/metrics').set('Authorization', bearer);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('SEG-17 unauthenticated calls consume the rate limit', async () => {
    const app = buildTestApp();

    for (let call = 0; call < 20; call += 1) {
      const response = await request(app).get('/internal/metrics');
      expect(response.status).toBe(401);
    }
    const limited = await request(app).get('/internal/metrics');

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('SEG-16 an empty configured token never authenticates', async () => {
    const service = { snapshot: () => Promise.reject(new Error('must not be reached')) };
    const app = express();
    app.use(
      createMetricsRouter({
        service,
        metricsToken: '',
        rateLimit: { windowMs: 60_000, limit: 20 },
      }),
    );
    app.use(errorHandler);

    const response = await request(app).get('/internal/metrics');
    const empty = await request(app).get('/internal/metrics').set('Authorization', 'Bearer  ');

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(empty.status).toBe(401);
  });

  it('RNF-12 the answer is never cached and carries no CORS headers', async () => {
    const app = buildTestApp();

    const ok = await request(app)
      .get('/internal/metrics')
      .set('Authorization', bearer)
      .set('Origin', 'http://localhost:3000');
    const denied = await request(app).get('/internal/metrics');

    expect(ok.headers['cache-control']).toBe('no-store');
    expect(denied.headers['cache-control']).toBe('no-store');
    expect(ok.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('SEG-16 the payload has no organization id, name, email or URL', async () => {
    const response = await request(buildTestApp())
      .get('/internal/metrics')
      .set('Authorization', bearer);

    const keys = collectKeys(response.body).filter((key) => !['ingest', 'export'].includes(key));
    expect(keys.filter((key) => /org|email|name|url|host|ip$/i.test(key))).toEqual([]);
  });

  it('SEG-18 the authorization header is redacted in the request log', async () => {
    const { destination, raw } = captureLines();
    const app = buildTestApp({ logger: createLogger({ level: 'info', destination }) });

    await request(app).get('/internal/metrics').set('Authorization', bearer);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    expect(raw()).toContain('[REDACTED]');
    expect(raw()).not.toContain(token);
  });
});
