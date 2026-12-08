import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp, webOrigin } from './fixtures/app.js';

const jsonBodyOfBytes = (bytes: number): string => JSON.stringify({ filler: 'x'.repeat(bytes) });

describe('json body limit', () => {
  it('SEG-16 rejects a JSON body over 100 KB with PAYLOAD_TOO_LARGE', async () => {
    const response = await request(buildTestApp())
      .post('/nope')
      .set('Origin', webOrigin)
      .set('Content-Type', 'application/json')
      .send(jsonBodyOfBytes(101 * 1024));

    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });

  it('SEG-16 accepts a JSON body just under 100 KB', async () => {
    const response = await request(buildTestApp())
      .post('/nope')
      .set('Origin', webOrigin)
      .set('Content-Type', 'application/json')
      .send(jsonBodyOfBytes(99 * 1024));

    expect(response.status).toBe(404);
  });
});
