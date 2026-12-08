import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { SocketEventCatalogSchema } from '../../src/openapi/socket-events.js';
import { buildTestApp } from '../fixtures/app.js';

describe('socket events catalog', () => {
  it('serves an empty catalog that matches its schema', async () => {
    const response = await request(buildTestApp()).get('/docs/socket-events.json');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.body).toEqual({ namespaces: {} });
    expect(SocketEventCatalogSchema.safeParse(response.body).success).toBe(true);
  });
});
