import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { VISITOR_TOKEN } from '../../config/widget.js';
import { z } from '../../lib/zod.js';
import { VISITOR_KEY_HEADER } from './visitor-auth.js';
import {
  CreateVisitorSessionBodySchema,
  PublicWidgetConfigSchema,
  VisitorSessionResponseSchema,
  WidgetConfigParamsSchema,
} from './widget-public.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

export const registerWidgetPublicOpenApi = (registry: OpenAPIRegistry): void => {
  registry.registerComponent('securitySchemes', 'VisitorToken', {
    type: 'http',
    scheme: 'bearer',
    description: `Visitor session token (prefix ${VISITOR_TOKEN.prefix}) returned once by POST /api/widget/sessions. Always sent together with the ${VISITOR_KEY_HEADER} header.`,
  });
  registry.registerParameter(
    'RelaybirdKey',
    z.string().openapi({
      param: { name: VISITOR_KEY_HEADER, in: 'header', required: true },
      description:
        'The current public key of the organization. A rotated key answers WIDGET_DISABLED.',
      example: 'pk_live_aBcDeFgHiJkLmNoPqRsTuVwX',
    }),
  );

  const configResponse = registry.register('PublicWidgetConfig', PublicWidgetConfigSchema);
  const sessionBody = registry.register('CreateVisitorSessionBody', CreateVisitorSessionBodySchema);
  const sessionResponse = registry.register('VisitorSessionResponse', VisitorSessionResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/widget/{publicKey}/config',
    summary: 'Public configuration of a chat widget',
    tags: ['widget'],
    request: { params: WidgetConfigParamsSchema },
    responses: {
      200: {
        description:
          'Public. Only the appearance and the allowed domains of the widget, answered with Access-Control-Allow-Origin: * and no credentials, and Cache-Control: no-store.',
        content: { 'application/json': { schema: configResponse } },
      },
      404: errorResponse(
        'WIDGET_DISABLED: unknown, malformed or rotated key, or deleted organization, always the same answer.',
      ),
      429: errorResponse('RATE_LIMITED: more than 120 requests per minute for this IP.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/widget/sessions',
    summary: 'Open an anonymous visitor session',
    tags: ['widget'],
    request: {
      body: { content: { 'application/json': { schema: sessionBody } } },
    },
    responses: {
      201: {
        description:
          'The visitor and its session token. The token is returned only here and only its hash is stored. Valid for 30 days, renewed on activity at most once per hour.',
        content: { 'application/json': { schema: sessionResponse } },
      },
      400: errorResponse('VALIDATION_FAILED: the locale or the body shape is invalid.'),
      403: errorResponse('ORIGIN_NOT_ALLOWED: the Origin header is not the web application.'),
      404: errorResponse('WIDGET_DISABLED: unknown, malformed or rotated key.'),
      429: errorResponse('RATE_LIMITED: more than 10 new sessions per hour for this IP.'),
    },
  });
};
