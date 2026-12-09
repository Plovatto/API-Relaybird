import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../../fixtures/app.js';

interface OpenApiDocument {
  paths: Record<string, Record<string, unknown>>;
  components: {
    securitySchemes: Record<string, unknown>;
    parameters: Record<string, unknown>;
  };
}

describe('widget OpenAPI', () => {
  it('documents both public routes, the VisitorToken scheme and the key header', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;

    expect(Object.keys(document.paths['/api/widget/{publicKey}/config'] ?? {})).toEqual(['get']);
    expect(Object.keys(document.paths['/api/widget/sessions'] ?? {})).toEqual(['post']);
    expect(document.components.securitySchemes.VisitorToken).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    expect(document.components.parameters.RelaybirdKey).toMatchObject({
      name: 'X-Relaybird-Key',
      in: 'header',
      required: true,
    });
  });
});
