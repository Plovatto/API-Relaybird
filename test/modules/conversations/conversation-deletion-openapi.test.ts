import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { staffEventContracts } from '../../../src/sockets/contracts.js';
import { buildTestApp } from '../../fixtures/app.js';

interface OpenApiDocument {
  paths: Record<string, Record<string, unknown>>;
}

describe('conversation deletion contracts', () => {
  it('documents DELETE /api/orgs/{orgId}/conversations/{id} with 204 and its error codes', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;

    expect(document.paths['/api/orgs/{orgId}/conversations/{id}']?.['delete']).toMatchObject({
      responses: { '204': {}, '401': {}, '403': {}, '404': {}, '409': {}, '429': {} },
    });
  });

  it('lists conversation:deleted in the socket events catalog', () => {
    expect(staffEventContracts['conversation:deleted']).toMatchObject({
      direction: 'server-to-client',
    });
  });
});
