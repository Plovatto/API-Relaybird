import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from '../../src/lib/zod.js';
import {
  buildSocketEventCatalog,
  SocketEventCatalogSchema,
} from '../../src/openapi/socket-events.js';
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

  it('RF-WID-05 the catalog lists the visitor events in their own namespace', async () => {
    const response = await request(buildTestApp()).get('/docs/socket-events.json');

    expect(SocketEventCatalogSchema.safeParse(response.body).success).toBe(true);
    expect(response.body).toMatchObject({
      namespaces: {
        '/visitor': {
          events: {
            'message:send': {
              direction: 'client-to-server',
              payload: { required: ['content', 'clientId'] },
              ack: {},
            },
            'message:new': {
              direction: 'server-to-client',
              payload: { properties: { feedback: {} } },
            },
            'message:delta': { direction: 'server-to-client' },
            'message:done': {
              direction: 'server-to-client',
              payload: { properties: { feedback: {} } },
            },
            typing: {
              direction: 'both',
              payload: { required: ['isTyping', 'by'] },
              clientPayload: { required: ['isTyping'] },
            },
            'conversation:status': { direction: 'server-to-client' },
          },
        },
      },
    });
    const catalog = response.body as { namespaces: Record<string, { events: object }> };
    expect(Object.keys(catalog.namespaces).sort()).toEqual(['/staff', '/visitor']);
    expect(Object.keys(catalog.namespaces['/staff']?.events ?? {})).not.toContain('message:done');
  });

  it('RF-WID-05 the same event name can live in two namespaces', () => {
    const contract = (description: string) => ({
      direction: 'client-to-server' as const,
      description,
      payload: z.object({ content: z.string() }),
    });

    const catalog = buildSocketEventCatalog({
      '/staff': { 'message:send': contract('staff') },
      '/visitor': { 'message:send': contract('visitor') },
    });

    expect(catalog.namespaces['/staff']?.events['message:send']).toMatchObject({
      description: 'staff',
    });
    expect(catalog.namespaces['/visitor']?.events['message:send']).toMatchObject({
      description: 'visitor',
    });
  });
});
