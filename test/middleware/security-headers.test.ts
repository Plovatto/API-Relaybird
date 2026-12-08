import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../fixtures/app.js';

describe('security headers', () => {
  it('SEG-05 sends HSTS for one year, nosniff and a strict referrer policy', async () => {
    const response = await request(buildTestApp()).get('/nope');

    expect(response.headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });

  it('SEG-05 keeps the default content security policy', async () => {
    const response = await request(buildTestApp()).get('/nope');

    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it('does not expose X-Powered-By on any answer', async () => {
    const response = await request(buildTestApp()).get('/nope');

    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
