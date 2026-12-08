import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { validEnvSource } from '../fixtures/env.js';

const captureLines = () => {
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString('utf8'));
      callback();
    },
  });
  return { destination, raw: () => chunks.join('') };
};

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

describe('logger', () => {
  it('SEG-18 redacts cookie and authorization headers from logs', async () => {
    const { destination, raw } = captureLines();
    const app = createApp({
      env: parseEnv(validEnvSource()),
      logger: createLogger({ level: 'info', destination }),
      llm: new FakeLlmProvider(),
    });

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

  it('includes requestId in every request log line', async () => {
    const { destination, raw } = captureLines();
    const app = createApp({
      env: parseEnv(validEnvSource()),
      logger: createLogger({ level: 'info', destination }),
      llm: new FakeLlmProvider(),
    });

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
