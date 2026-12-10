import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../../fixtures/app.js';

interface OpenApiDocument {
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

describe('widget messages OpenAPI', () => {
  it('documents POST /api/widget/messages with the visitor token, the key header and the error codes', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;
    const path = document.paths['/api/widget/messages'];

    expect(Object.keys(path ?? {})).toEqual(['post']);
    expect(path?.['post']).toMatchObject({
      security: [{ VisitorToken: [] }],
      parameters: [{ name: 'X-Relaybird-Key', in: 'header', required: true }],
      responses: {
        '200': {},
        '400': {},
        '401': {},
        '403': {},
        '404': {},
        '429': {},
      },
    });
    expect(Object.keys(document.components.schemas)).toEqual(
      expect.arrayContaining(['SendWidgetMessageBody', 'SendWidgetMessageResponse']) as string[],
    );
  });

  it('documents GET /api/widget/conversation with the visitor token and the key header', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;
    const path = document.paths['/api/widget/conversation'];

    expect(Object.keys(path ?? {})).toEqual(['get']);
    expect(path?.['get']).toMatchObject({
      security: [{ VisitorToken: [] }],
      parameters: [{ name: 'X-Relaybird-Key', in: 'header', required: true }],
      responses: { '200': {}, '401': {}, '404': {} },
    });
    expect(Object.keys(document.components.schemas)).toContain('WidgetConversationResponse');
  });

  it('documents POST /api/widget/feedback with the visitor token and the error codes', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;
    const path = document.paths['/api/widget/feedback'];

    expect(Object.keys(path ?? {})).toEqual(['post']);
    expect(path?.['post']).toMatchObject({
      security: [{ VisitorToken: [] }],
      parameters: [{ name: 'X-Relaybird-Key', in: 'header', required: true }],
      responses: { '200': {}, '400': {}, '401': {}, '403': {}, '404': {} },
    });
    expect(Object.keys(document.components.schemas)).toEqual(
      expect.arrayContaining(['WidgetFeedbackBody', 'WidgetFeedbackResponse']) as string[],
    );
  });

  it('documents POST /api/widget/handoff with its optional body and error codes', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;
    const path = document.paths['/api/widget/handoff'];

    expect(Object.keys(path ?? {})).toEqual(['post']);
    expect(path?.['post']).toMatchObject({
      security: [{ VisitorToken: [] }],
      parameters: [{ name: 'X-Relaybird-Key', in: 'header', required: true }],
      requestBody: { required: false },
      responses: { '200': {}, '400': {}, '401': {}, '403': {}, '404': {}, '409': {} },
    });
    expect(Object.keys(document.components.schemas)).toEqual(
      expect.arrayContaining(['WidgetHandoffBody', 'WidgetHandoffResponse']) as string[],
    );
  });

  it('documents POST /api/widget/contact with the consent rule and error codes', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;
    const path = document.paths['/api/widget/contact'];

    expect(Object.keys(path ?? {})).toEqual(['post']);
    expect(path?.['post']).toMatchObject({
      security: [{ VisitorToken: [] }],
      parameters: [{ name: 'X-Relaybird-Key', in: 'header', required: true }],
      responses: { '200': {}, '400': {}, '401': {}, '403': {}, '404': {}, '409': {} },
    });
    expect(Object.keys(document.components.schemas)).toEqual(
      expect.arrayContaining(['WidgetContactBody', 'WidgetContactResponse']) as string[],
    );
  });

  it('documents POST /api/widget/close with the visitor token and error codes', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');
    const document = response.body as OpenApiDocument;
    const path = document.paths['/api/widget/close'];

    expect(Object.keys(path ?? {})).toEqual(['post']);
    expect(path?.['post']).toMatchObject({
      security: [{ VisitorToken: [] }],
      parameters: [{ name: 'X-Relaybird-Key', in: 'header', required: true }],
      responses: { '200': {}, '401': {}, '403': {}, '404': {}, '409': {} },
    });
    expect(Object.keys(document.components.schemas)).toContain('WidgetCloseResponse');
  });
});
