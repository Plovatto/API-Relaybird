import { v7 as uuidv7 } from 'uuid';
import { limitsFor } from '../../config/plans.js';
import type { Database } from '../../database/client.js';
import { lockOrganization } from '../../database/locks.js';
import type { WebhookEndpoint } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import type { HostResolver } from '../../lib/ssrf-guard.js';
import type { AuditService } from '../audit/index.js';
import type {
  CreateWebhookBody,
  CreateWebhookResponse,
  RotateWebhookSecretResponse,
  UpdateWebhookBody,
  WebhookActor,
  WebhookEndpointListResponse,
  WebhookEndpointRecord,
  WebhookEndpointResponse,
} from './webhook-endpoints.model.js';
import {
  countWebhookEndpoints,
  deleteWebhookEndpoint,
  findWebhookEndpoint,
  insertWebhookEndpoint,
  latestDeliveries,
  listWebhookEndpoints,
  updateWebhookEndpoint,
  type WebhookEndpointChanges,
} from './webhook-endpoints.repository.js';
import { generateWebhookSecret, type WebhookSecretBox } from './webhook-secret.js';
import { assertWebhookUrl, WebhookUrlBlockedError } from './webhook-url.js';
import { webhooksMessages } from './webhooks.messages.js';

export interface WebhookEndpointsServiceDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  secretBox: WebhookSecretBox;
  allowLoopback: boolean;
  urlResolver?: HostResolver;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const toResponse = ({
  endpoint,
  lastDelivery,
}: WebhookEndpointRecord): WebhookEndpointResponse => ({
  id: endpoint.id,
  url: endpoint.url,
  description: endpoint.description,
  events: endpoint.events,
  isActive: endpoint.isActive,
  disabledReason: endpoint.disabledReason,
  failingSince: endpoint.failingSince?.toISOString() ?? null,
  createdAt: endpoint.createdAt.toISOString(),
  updatedAt: endpoint.updatedAt.toISOString(),
  lastDelivery: lastDelivery
    ? { status: lastDelivery.status, at: lastDelivery.at.toISOString() }
    : null,
});

const uniqueEvents = <T>(events: T[]): T[] => [...new Set(events)];

const changesOf = (
  body: UpdateWebhookBody,
  url: string | undefined,
  now: Date,
): WebhookEndpointChanges => ({
  ...(url === undefined ? {} : { url }),
  ...(body.description === undefined ? {} : { description: body.description }),
  ...(body.events === undefined ? {} : { events: uniqueEvents(body.events) }),
  ...(body.isActive === undefined ? {} : { isActive: body.isActive }),
  ...(body.isActive === true ? { disabledReason: null, failingSince: null } : {}),
  updatedAt: now,
});

export const createWebhookEndpointsService = ({
  db,
  clock,
  audit,
  secretBox,
  allowLoopback,
  urlResolver,
}: WebhookEndpointsServiceDeps) => {
  const checkUrl = async (url: string): Promise<string> => {
    try {
      const checked = await assertWebhookUrl(url, {
        allowLoopback,
        ...(urlResolver ? { resolver: urlResolver } : {}),
      });
      return checked.url.href;
    } catch (error) {
      if (error instanceof WebhookUrlBlockedError) {
        throw new AppError(400, 'URL_BLOCKED', webhooksMessages.URL_BLOCKED, {
          reason: error.reason,
        });
      }
      throw error;
    }
  };

  const withDeliveries = async (
    organizationId: string,
    endpoints: WebhookEndpoint[],
  ): Promise<WebhookEndpointRecord[]> => {
    const latest = await latestDeliveries(
      db,
      organizationId,
      endpoints.map(({ id }) => id),
    );
    return endpoints.map((endpoint) => ({
      endpoint,
      lastDelivery: latest.get(endpoint.id) ?? null,
    }));
  };

  const list = async (organizationId: string): Promise<WebhookEndpointListResponse> => ({
    items: (
      await withDeliveries(organizationId, await listWebhookEndpoints(db, organizationId))
    ).map(toResponse),
  });

  const get = async (
    organizationId: string,
    endpointId: string,
  ): Promise<WebhookEndpointResponse> => {
    const endpoint = await findWebhookEndpoint(db, organizationId, endpointId);
    if (!endpoint) throw notFound();
    const [record] = await withDeliveries(organizationId, [endpoint]);
    if (!record) throw notFound();
    return toResponse(record);
  };

  const create = async (
    actor: WebhookActor,
    body: CreateWebhookBody,
  ): Promise<CreateWebhookResponse> => {
    const url = await checkUrl(body.url);
    const organizationId = actor.organization.id;
    const id = uuidv7();
    const secret = generateWebhookSecret();
    const events = uniqueEvents(body.events);

    const endpoint = await db.transaction(async (tx) => {
      await lockOrganization(tx, organizationId);
      const used = await countWebhookEndpoints(tx, organizationId);
      const limit = limitsFor(actor.organization.plan).webhookEndpoints;
      if (used >= limit) {
        throw new AppError(422, 'PLAN_LIMIT_REACHED', messages.PLAN_LIMIT_REACHED, {
          resource: 'webhookEndpoints',
          limit,
          used,
        });
      }
      const created = await insertWebhookEndpoint(tx, organizationId, {
        id,
        url,
        description: body.description ?? null,
        events,
        secretEncrypted: secretBox.seal(secret, id),
        createdBy: actor.membershipId,
        createdAt: clock(),
        updatedAt: clock(),
      });
      if (!created) throw new AppError(500, 'INTERNAL_ERROR', messages.INTERNAL_ERROR);
      await audit.record(tx, {
        organizationId,
        type: 'webhook.created',
        actorUserId: actor.userId,
        targetType: 'webhook',
        targetId: id,
        metadata: { events },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      return created;
    });

    return { endpoint: toResponse({ endpoint, lastDelivery: null }), secret };
  };

  const update = async (
    actor: WebhookActor,
    endpointId: string,
    body: UpdateWebhookBody,
  ): Promise<WebhookEndpointResponse> => {
    const organizationId = actor.organization.id;
    const existing = await findWebhookEndpoint(db, organizationId, endpointId);
    if (!existing) throw notFound();
    const fields = Object.keys(body);
    if (fields.length === 0) return get(organizationId, endpointId);
    const url = body.url === undefined ? undefined : await checkUrl(body.url);

    await db.transaction(async (tx) => {
      const updated = await updateWebhookEndpoint(
        tx,
        organizationId,
        endpointId,
        changesOf(body, url, clock()),
      );
      if (!updated) throw notFound();
      await audit.record(tx, {
        organizationId,
        type: 'webhook.updated',
        actorUserId: actor.userId,
        targetType: 'webhook',
        targetId: endpointId,
        metadata: { fields },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    return get(organizationId, endpointId);
  };

  const remove = async (actor: WebhookActor, endpointId: string): Promise<void> => {
    const organizationId = actor.organization.id;
    await db.transaction(async (tx) => {
      if (!(await deleteWebhookEndpoint(tx, organizationId, endpointId))) throw notFound();
      await audit.record(tx, {
        organizationId,
        type: 'webhook.deleted',
        actorUserId: actor.userId,
        targetType: 'webhook',
        targetId: endpointId,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
  };

  const rotateSecret = async (
    actor: WebhookActor,
    endpointId: string,
  ): Promise<RotateWebhookSecretResponse> => {
    const organizationId = actor.organization.id;
    const secret = generateWebhookSecret();
    await db.transaction(async (tx) => {
      const updated = await updateWebhookEndpoint(tx, organizationId, endpointId, {
        secretEncrypted: secretBox.seal(secret, endpointId),
        updatedAt: clock(),
      });
      if (!updated) throw notFound();
      await audit.record(tx, {
        organizationId,
        type: 'webhook.secret_rotated',
        actorUserId: actor.userId,
        targetType: 'webhook',
        targetId: endpointId,
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
    });
    return { secret };
  };

  return { list, get, create, update, remove, rotateSecret };
};

export type WebhookEndpointsService = ReturnType<typeof createWebhookEndpointsService>;
