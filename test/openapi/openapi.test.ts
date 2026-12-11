import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../fixtures/app.js';

describe('docs', () => {
  it('serves the OpenAPI 3.1 document with the health route', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.body).toMatchObject({
      openapi: '3.1.0',
      info: { title: 'Relaybird API' },
    });
    const document = response.body as {
      paths: Record<string, { get?: { responses?: Record<string, unknown> } }>;
    };
    expect(Object.keys(document.paths['/health']?.get?.responses ?? {})).toEqual(['200', '503']);
  });

  it('RNF-12 documents the internal metrics route behind the bearer scheme', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');

    expect(response.body).toMatchObject({
      paths: {
        '/internal/metrics': {
          get: { tags: ['internal'], security: [{ bearerAuth: [] }] },
        },
      },
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
    });
  });

  it('documents the shared error body', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');

    expect(response.body).toMatchObject({
      components: {
        schemas: {
          ErrorBody: {
            type: 'object',
            required: ['code', 'message', 'details'],
          },
        },
      },
    });
  });

  it('RF-HUM-01 registers the conversation summary and staff message components', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');

    expect(response.body).toMatchObject({
      components: {
        schemas: {
          ConversationSummary: { type: 'object' },
          StaffMessage: { type: 'object' },
        },
      },
    });
  });

  it('serves the Swagger UI at /docs without relaxing the content security policy', async () => {
    const response = await request(buildTestApp()).get('/docs/');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.text).toContain('swagger-ui');
    expect(response.headers['content-security-policy']).toContain("script-src 'self'");
    expect(response.headers['content-security-policy']).not.toContain("'unsafe-eval'");
  });

  it('redirects /docs to /docs/ so the Swagger UI assets resolve', async () => {
    const response = await request(buildTestApp()).get('/docs');

    expect(response.status).toBe(301);
    expect(response.headers['location']).toBe('/docs/');
  });

  it('keeps the strict content security policy on the other routes', async () => {
    const response = await request(buildTestApp()).get('/health');

    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
  });
});
