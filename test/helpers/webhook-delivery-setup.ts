import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../src/database/client.js';
import {
  organizations,
  webhookDeliveries,
  webhookEndpoints,
  type NewWebhookDelivery,
  type NewWebhookEndpoint,
} from '../../src/database/schema/index.js';
import {
  createWebhookSecretBox,
  generateWebhookSecret,
} from '../../src/modules/webhooks/webhook-secret.js';
import { validEnvSource } from '../fixtures/env.js';
import { buildOrganization } from './identity-rows.js';
import { buildWebhookDelivery, buildWebhookEndpoint } from './webhook-rows.js';

export const WEBHOOK_TEST_START = new Date('2026-05-01T12:00:00.000Z');

export const createManualClock = (start: Date = WEBHOOK_TEST_START) => {
  let current = start;
  return {
    clock: () => current,
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
    set: (next: Date) => {
      current = next;
    },
  };
};

export const webhookSecretBox = () =>
  createWebhookSecretBox(validEnvSource().ENCRYPTION_KEY as string);

export const seedWebhookOrganization = async (db: Database): Promise<string> => {
  const organization = buildOrganization();
  await db.insert(organizations).values(organization);
  return organization.id;
};

export const seedWebhookEndpoint = async (
  db: Database,
  organizationId: string,
  overrides: Partial<NewWebhookEndpoint> = {},
): Promise<{ id: string; secret: string }> => {
  const id = uuidv7();
  const secret = generateWebhookSecret();
  await db
    .insert(webhookEndpoints)
    .values(
      buildWebhookEndpoint(organizationId, {
        id,
        secretEncrypted: webhookSecretBox().seal(secret, id),
        ...overrides,
      }),
    );
  return { id, secret };
};

export const seedWebhookDelivery = async (
  db: Database,
  organizationId: string,
  endpointId: string,
  overrides: Partial<NewWebhookDelivery> = {},
): Promise<string> => {
  const id = uuidv7();
  await db
    .insert(webhookDeliveries)
    .values(buildWebhookDelivery(organizationId, endpointId, { ...overrides, id }));
  return id;
};
