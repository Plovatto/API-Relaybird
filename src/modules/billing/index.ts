import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { createBillingRouter } from './billing.routes.js';
import { createBillingService } from './billing.service.js';

export interface BillingModuleDeps {
  db: Database;
  clock: Clock;
  billingConfigured: boolean;
}

export const createBillingModule = (deps: BillingModuleDeps): { router: Router } => ({
  router: createBillingRouter({ service: createBillingService(deps) }),
});

export { registerBillingOpenApi } from './billing.openapi.js';
export { createStripeGateway, type StripeGateway } from './stripe-gateway.js';
