import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  WidgetParamsSchema,
  WidgetSettingsBodySchema,
  WidgetSettingsResponseSchema,
} from './widget-settings.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
const UNAUTHENTICATED = 'UNAUTHENTICATED: no valid session cookie.';
const FORBIDDEN = 'FORBIDDEN: the role of the member lacks widget:write (agents).';
const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';

export const registerWidgetSettingsOpenApi = (registry: OpenAPIRegistry): void => {
  const body = registry.register('WidgetSettingsBody', WidgetSettingsBodySchema);
  const response = registry.register('WidgetSettings', WidgetSettingsResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/widget',
    summary: 'Widget settings of the organization',
    description:
      'Returns the public key, color, side, launcher label (null shows the translated default), allowed domains, test mode, badge switch and up to 5 installations: the distinct page origins where the widget was opened, with the latest visit, newest first. An organization created before the widget existed gets its settings row, with a new public key and the defaults (color #2563eb, side right, no domains, test mode off, badge shown), on the first call, and the same key afterwards. An empty domain list means the widget runs nowhere. There is no widget:read permission, so reading also requires widget:write (owner and admin).',
    tags: ['widget'],
    request: { params: WidgetParamsSchema },
    responses: {
      200: {
        description: 'The widget settings.',
        content: { 'application/json': { schema: response } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/orgs/{orgId}/widget',
    summary: 'Save the widget settings',
    description:
      'Replaces every editable field. The color is a lowercase hex value such as #2563eb (uppercase is lowercased); the side is right or left; the launcher label is 1 to 30 characters or null. Allowed domains: up to 10 hostnames, each lowercased (internationalized names converted to ASCII), optionally prefixed by *. for subdomains, with no scheme, path or port and at least two labels; duplicates are removed. localhost and 127.0.0.1, with an optional port, are accepted only while testMode is true. Hiding the badge is refused on the Free plan. A change records widget.updated in the audit log with the names of the changed fields only. Requires widget:write (owner and admin).',
    tags: ['widget'],
    request: {
      params: WidgetParamsSchema,
      body: { content: { 'application/json': { schema: body } } },
    },
    responses: {
      200: {
        description: 'The saved widget settings.',
        content: { 'application/json': { schema: response } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: a field is missing or invalid, more than 10 domains, or a domain entry is malformed (details.fields names allowedDomains.<index>).',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ORG),
      422: errorResponse(
        'PLAN_LIMIT_REACHED: hideBadge is true on the Free plan (details.resource is widgetBadge).',
      ),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/widget/rotate-key',
    summary: 'Generate a new public key',
    description:
      'Writes a new public key in one update and returns the settings. The old key stops working at once (the public configuration answers WIDGET_DISABLED for it) and every visitor socket of the organization is disconnected. Records widget.key_rotated in the audit log, without the key. Requires widget:write (owner and admin).',
    tags: ['widget'],
    request: { params: WidgetParamsSchema },
    responses: {
      200: {
        description: 'The widget settings with the new public key.',
        content: { 'application/json': { schema: response } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(FORBIDDEN),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });
};
