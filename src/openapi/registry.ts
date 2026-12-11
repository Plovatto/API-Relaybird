import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../lib/zod.js';
import { registerAnalyticsOpenApi } from '../modules/analytics/index.js';
import { registerAssistantOpenApi } from '../modules/assistant/index.js';
import { registerAuditOpenApi } from '../modules/audit/index.js';
import { registerAuthOpenApi } from '../modules/auth/index.js';
import { registerBillingOpenApi } from '../modules/billing/index.js';
import {
  registerStaffConversationsOpenApi,
  registerStaffConversationDetailOpenApi,
  registerStaffMessagesOpenApi,
  registerStaffTransitionsOpenApi,
  registerWidgetMessagesOpenApi,
} from '../modules/conversations/index.js';
import { registerDocumentsOpenApi } from '../modules/documents/index.js';
import { registerExportsOpenApi } from '../modules/exports/index.js';
import { registerFaqOpenApi } from '../modules/faq/index.js';
import { HealthResponseSchema } from '../modules/health/index.js';
import { registerInvitesOpenApi } from '../modules/invites/index.js';
import { registerMembersOpenApi } from '../modules/members/index.js';
import { registerPresenceOpenApi } from '../modules/presence/index.js';
import { registerMetricsOpenApi } from '../modules/metrics/index.js';
import { registerOrganizationsOpenApi } from '../modules/organizations/index.js';
import {
  registerWebhookEndpointsOpenApi,
  registerWebhookEventsOpenApi,
} from '../modules/webhooks/index.js';
import {
  registerWidgetPublicOpenApi,
  registerWidgetSettingsOpenApi,
} from '../modules/widget/index.js';
import { ConversationSummarySchema, StaffMessageSchema } from '../sockets/staff-contracts.js';

const ErrorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()),
});

export const createRegistry = (): OpenAPIRegistry => {
  const registry = new OpenAPIRegistry();
  registry.register('ErrorBody', ErrorBodySchema);
  registry.register('ConversationSummary', ConversationSummarySchema);
  registry.register('StaffMessage', StaffMessageSchema);
  const healthResponse = registry.register('HealthResponse', HealthResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/health',
    summary: 'Service, database and storage health',
    tags: ['health'],
    responses: {
      200: {
        description: 'The database is up. The status is degraded when the storage is down.',
        content: { 'application/json': { schema: healthResponse } },
      },
      503: {
        description: 'The database is down or did not answer in time.',
        content: { 'application/json': { schema: healthResponse } },
      },
    },
  });

  registerMetricsOpenApi(registry);
  registerAuthOpenApi(registry);
  registerOrganizationsOpenApi(registry);
  registerAuditOpenApi(registry);
  registerMembersOpenApi(registry);
  registerBillingOpenApi(registry);
  registerPresenceOpenApi(registry);
  registerInvitesOpenApi(registry);
  registerDocumentsOpenApi(registry);
  registerExportsOpenApi(registry);
  registerFaqOpenApi(registry);
  registerAnalyticsOpenApi(registry);
  registerAssistantOpenApi(registry);
  registerWidgetSettingsOpenApi(registry);
  registerWebhookEndpointsOpenApi(registry);
  registerWebhookEventsOpenApi(registry);
  registerWidgetPublicOpenApi(registry);
  registerWidgetMessagesOpenApi(registry);
  registerStaffConversationsOpenApi(registry);
  registerStaffConversationDetailOpenApi(registry);
  registerStaffTransitionsOpenApi(registry);
  registerStaffMessagesOpenApi(registry);

  return registry;
};
