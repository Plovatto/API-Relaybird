import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { SocketEventCatalogSchema } from '../../src/openapi/socket-events.js';
import { buildTestApp } from '../fixtures/app.js';

describe('socket events catalog', () => {
  it('serves a catalog that matches its schema and lists org:join and member:removed with their payload schemas', async () => {
    const response = await request(buildTestApp()).get('/docs/socket-events.json');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(SocketEventCatalogSchema.safeParse(response.body).success).toBe(true);
    expect(response.body).toMatchObject({
      namespaces: {
        '/staff': {
          events: {
            'org:join': {
              direction: 'client-to-server',
              payload: {
                type: 'object',
                properties: { orgId: { type: 'string', format: 'uuid' } },
                required: ['orgId'],
              },
            },
            'member:removed': {
              direction: 'server-to-client',
              payload: {
                type: 'object',
                properties: { orgId: { type: 'string', format: 'uuid' } },
                required: ['orgId'],
              },
            },
          },
        },
      },
    });
  });

  it('RF-DOC-07 the catalog lists document:status sent to the staff namespace', async () => {
    const response = await request(buildTestApp()).get('/docs/socket-events.json');

    expect(response.body).toMatchObject({
      namespaces: {
        '/staff': {
          events: {
            'document:status': {
              direction: 'server-to-client',
              payload: {
                type: 'object',
                required: ['documentId', 'status', 'progress', 'errorCode'],
              },
            },
          },
        },
      },
    });
  });
});
