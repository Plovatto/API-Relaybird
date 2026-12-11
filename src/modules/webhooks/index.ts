import { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { HostResolver } from '../../lib/ssrf-guard.js';
import type { AuditService } from '../audit/index.js';
import { createWebhookDeliveriesRouter } from './webhook-deliveries.routes.js';
import { createWebhookDeliveriesService } from './webhook-deliveries.service.js';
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
}: WebhooksModuleDeps): { router: Router } => {
  const router = Router();
  router.use(
    createWebhookEndpointsRouter({
      service: createWebhookEndpointsService({
        ...deps,
        secretBox: createWebhookSecretBox(encryptionKey),
      }),
    }),
    createWebhookDeliveriesRouter({
      service: createWebhookDeliveriesService({ db: deps.db, clock: deps.clock }),
    }),
  );
  return { router };
};

export { createWebhookDeliveryHandler } from './webhook-delivery.job.js';
export { createWebhookSecretBox } from './webhook-secret.js';
export { registerWebhookDeliveriesOpenApi } from './webhook-deliveries.openapi.js';
export { registerWebhookEndpointsOpenApi } from './webhook-endpoints.openapi.js';
