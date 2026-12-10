import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/config/logger.js';
import { buildTestApp } from '../fixtures/app.js';
import { captureLines } from '../helpers/log-capture.js';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

describe('logger', () => {
  it('SEG-18 redacts cookie and authorization headers from logs', async () => {
    const { destination, raw } = captureLines();
    const app = buildTestApp({ logger: createLogger({ level: 'info', destination }) });

    await request(app)
      .get('/nope')
      .set('Cookie', 'session=top-secret-cookie')
      .set('Authorization', 'Bearer top-secret-token');
    await flush();

    const output = raw();
    expect(output).toContain('[REDACTED]');
    expect(output).not.toContain('top-secret-cookie');
    expect(output).not.toContain('top-secret-token');
  });

  it('redacts sensitive keys at the top level and one level deep', () => {
    const { destination, raw } = captureLines();
    const logger = createLogger({ level: 'info', destination });

    logger.info({ password: 'plain-pass', body: { refreshToken: 'plain-refresh' } }, 'payload');

    const output = raw();
    expect(output).not.toContain('plain-pass');
    expect(output).not.toContain('plain-refresh');
  });

  it('PRIV-03 request logs carry no client IP', async () => {
    const { destination, raw } = captureLines();
    const app = buildTestApp({ logger: createLogger({ level: 'info', destination }) });

    await request(app)
      .get('/nope')
      .set('X-Forwarded-For', '203.0.113.77, 198.51.100.8')
      .set('X-Real-IP', '203.0.113.78')
      .set('Forwarded', 'for=203.0.113.79');
    await flush();

    const output = raw();
    expect(output.length).toBeGreaterThan(0);
    expect(output).not.toContain('203.0.113.7');
    expect(output).not.toContain('198.51.100.8');
    expect(output).not.toContain('remoteAddress');
    expect(output).not.toContain('remotePort');
    expect(output).toContain('[REDACTED]');
  });

  it('PRIV-03 keeps the useful request fields in the log line', async () => {
    const { destination, raw } = captureLines();
    const app = buildTestApp({ logger: createLogger({ level: 'info', destination }) });

    await request(app).get('/nope').set('User-Agent', 'logger-test');
    await flush();

    const lines = raw()
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines.some((line) => line.req !== undefined && line.res !== undefined)).toBe(true);
    expect(lines).toContainEqual(
      expect.objectContaining({
        req: expect.objectContaining({ method: 'GET', url: '/nope' }) as unknown,
      }),
    );
  });

  it('includes requestId in every request log line', async () => {
    const { destination, raw } = captureLines();
    const app = buildTestApp({ logger: createLogger({ level: 'info', destination }) });

    const response = await request(app).get('/nope');
    await flush();

    const lines = raw()
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { requestId?: string });
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.requestId).toBe(response.headers['x-request-id']);
    }
  });
});
