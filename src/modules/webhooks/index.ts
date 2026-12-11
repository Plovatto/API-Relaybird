import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { HostResolver } from '../../lib/ssrf-guard.js';
import type { AuditService } from '../audit/index.js';
import { createWebhookEndpointsRouter } from './webhook-endpoints.routes.js';
import { createWebhookEndpointsService } from './webhook-endpoints.service.js';
import { createWebhookSecretBox } from './webhook-secret.js';

export interface WebhooksModuleDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  encryptionKey: string;
  allowLoopback: boolean;
  urlResolver?: HostResolver;
}

export const createWebhooksModule = ({
  encryptionKey,
  ...deps
}: WebhooksModuleDeps): { router: Router } => ({
  router: createWebhookEndpointsRouter({
    service: createWebhookEndpointsService({
      ...deps,
      secretBox: createWebhookSecretBox(encryptionKey),
    }),
  }),
});

export { createWebhookDeliveryHandler } from './webhook-delivery.job.js';
export {
  createWebhookEventsPort,
  noopWebhookEventsPort,
  type WebhookEventsPort,
} from './webhook-dispatch.js';
export { emitWebhookEvent } from './webhook-events.js';
export { registerWebhookEventsOpenApi } from './webhook-events.openapi.js';
export { createWebhookSecretBox } from './webhook-secret.js';
export { registerWebhookEndpointsOpenApi } from './webhook-endpoints.openapi.js';
export { countWebhookEndpoints } from './webhook-endpoints.repository.js';
