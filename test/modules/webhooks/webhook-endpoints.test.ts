import { and, eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { limitsFor } from '../../../src/config/plans.js';
import {
  auditEvents,
  organizations,
  webhookDeliveries,
  webhookEndpoints,
  type AuditEventType,
  type Plan,
  type Role,
} from '../../../src/database/schema/index.js';
import { createWebhookSecretBox } from '../../../src/modules/webhooks/webhook-secret.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { validEnvSource } from '../../fixtures/env.js';
import { createAccount, signUp } from '../../helpers/auth.js';
import { only } from '../../helpers/rows.js';
import { buildWebhookDelivery, buildWebhookEndpoint } from '../../helpers/webhook-rows.js';

interface EndpointBody {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  isActive: boolean;
  disabledReason: string | null;
  failingSince: string | null;
  lastDelivery: { status: string; at: string } | null;
}

interface CreatedBody {
  endpoint: EndpointBody;
  secret: string;
}

const PUBLIC_ADDRESS = '93.184.216.34';

const HOSTS: Record<string, string> = {
  'hooks.example.com': PUBLIC_ADDRESS,
  'internal.example.com': '10.0.0.8',
  'loopback.example.com': '127.0.0.1',
  'metadata.example.com': '169.254.169.254',
  'linklocal.example.com': 'fe80::1',
};

const resolver = (hostname: string): Promise<string[]> => {
  const address = HOSTS[hostname];
  return address === undefined
    ? Promise.reject(new Error('ENOTFOUND'))
    : Promise.resolve([address]);
};

const buildApp = (): Express => buildTestApp({ urlResolver: resolver });

const buildLoopbackApp = (): Express =>
  buildTestApp({ urlResolver: resolver }, { WEBHOOK_ALLOW_LOOPBACK: 'true' });

const PUBLIC_URL = 'https://hooks.example.com/relaybird';

const webhooksUrl = (orgId: string, suffix = '') => `/api/orgs/${orgId}/webhooks${suffix}`;

const post = (app: Express, cookie: string, url: string, body?: object) =>
  request(app)
    .post(url)
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send(body ?? {});

const create = (app: Express, orgId: string, cookie: string, body: object) =>
  post(app, cookie, webhooksUrl(orgId), body);

const validBody = (overrides: object = {}) => ({
  url: PUBLIC_URL,
  events: ['conversation.created', 'message.created'],
  ...overrides,
});

const patch = (app: Express, orgId: string, id: string, cookie: string, body: object) =>
  request(app)
    .patch(webhooksUrl(orgId, `/${id}`))
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send(body);

const readOne = (app: Express, orgId: string, id: string, cookie: string) =>
  request(app)
    .get(webhooksUrl(orgId, `/${id}`))
    .set('Cookie', cookie);

const setPlan = async (organizationId: string, plan: Plan) => {
  await sharedDb().update(organizations).set({ plan }).where(eq(organizations.id, organizationId));
};

const proOwner = async (app: Express) => {
  const owner = await signUp(app);
  const orgId = owner.body.organization.id;
  await setPlan(orgId, 'pro');
  return { cookie: owner.cookie, orgId };
};

const eventsOf = (organizationId: string, type: AuditEventType) =>
  sharedDb()
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.type, type)));

const storedEndpoint = async (id: string) =>
  only(await sharedDb().select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)));

const secretBox = () => createWebhookSecretBox(validEnvSource().ENCRYPTION_KEY as string);

describe('POST /api/orgs/:orgId/webhooks', () => {
  it('RF-HOOK-01 creating an endpoint returns the secret once and later reads never include it', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const response = await create(app, orgId, owner.cookie, validBody({ description: 'n8n' }));

    expect(response.status).toBe(201);
    const { endpoint, secret } = response.body as CreatedBody;
    expect(secret).toMatch(/^whsec_/);
    expect(endpoint).toMatchObject({
      url: PUBLIC_URL,
      description: 'n8n',
      events: ['conversation.created', 'message.created'],
      isActive: true,
      disabledReason: null,
      failingSince: null,
      lastDelivery: null,
    });
    expect(endpoint).not.toHaveProperty('secret');
    expect(endpoint).not.toHaveProperty('secretEncrypted');

    const one = await readOne(app, orgId, endpoint.id, owner.cookie);
    const list = await request(app).get(webhooksUrl(orgId)).set('Cookie', owner.cookie);
    expect(one.status).toBe(200);
    expect(list.status).toBe(200);
    expect(JSON.stringify(one.body)).not.toContain(secret);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect(list.body).toMatchObject({ items: [{ id: endpoint.id }] });
  });

  it('RF-HOOK-01 the stored secret is encrypted and bound to the endpoint', async () => {
    const app = buildApp();
    const owner = await signUp(app);

    const response = await create(app, owner.body.organization.id, owner.cookie, validBody());

    const { endpoint, secret } = response.body as CreatedBody;
    const stored = await storedEndpoint(endpoint.id);
    expect(stored.secretEncrypted).not.toContain(secret);
    expect(stored.secretEncrypted.startsWith('v1.')).toBe(true);
    expect(secretBox().open(stored.secretEncrypted, endpoint.id)).toBe(secret);
    expect(() => secretBox().open(stored.secretEncrypted, stored.organizationId)).toThrow();
  });

  it('RF-HOOK-01 http://localhost is accepted only with WEBHOOK_ALLOW_LOOPBACK and other http addresses are refused', async () => {
    const app = buildLoopbackApp();
    const owner = await proOwner(app);

    const local = await create(
      app,
      owner.orgId,
      owner.cookie,
      validBody({ url: 'http://localhost:5678/webhook/relaybird' }),
    );
    const plain = await create(
      app,
      owner.orgId,
      owner.cookie,
      validBody({ url: 'http://hooks.example.com/relaybird' }),
    );

    expect(local.status).toBe(201);
    expect(plain.status).toBe(400);
    expect(plain.body).toMatchObject({ code: 'URL_BLOCKED', details: { reason: 'scheme' } });
  });

  it('SEG-12 http://localhost is refused by default, even outside production', async () => {
    const app = buildApp();
    const owner = await signUp(app);

    const response = await create(
      app,
      owner.body.organization.id,
      owner.cookie,
      validBody({ url: 'http://localhost:5678/webhook/relaybird' }),
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'URL_BLOCKED', details: { reason: 'scheme' } });
  });

  it('SEG-12 the stored url is the normalized one', async () => {
    const app = buildApp();
    const owner = await signUp(app);

    const response = await create(
      app,
      owner.body.organization.id,
      owner.cookie,
      validBody({ url: 'https://HOOKS.example.com:443/a/../relaybird?x=1' }),
    );

    expect(response.status).toBe(201);
    const { endpoint } = response.body as CreatedBody;
    expect(endpoint.url).toBe('https://hooks.example.com/relaybird?x=1');
    expect((await storedEndpoint(endpoint.id)).url).toBe('https://hooks.example.com/relaybird?x=1');
  });

  it.each([
    ['a decimal address', 'https://2130706433/hook'],
    ['a hexadecimal address', 'https://0x7f.1/hook'],
    ['an IPv4-mapped IPv6 address', 'https://[::ffff:127.0.0.1]/hook'],
    ['the unspecified address', 'https://0.0.0.0/hook'],
    ['a unique local IPv6 address', 'https://[fd00::1]/hook'],
  ])('SEG-12 %s is refused as a private address', async (_label, url) => {
    const app = buildApp();
    const owner = await signUp(app);

    const response = await create(
      app,
      owner.body.organization.id,
      owner.cookie,
      validBody({ url }),
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'URL_BLOCKED',
      details: { reason: 'private_address' },
    });
  });

  it.each([
    ['a private address', 'https://internal.example.com/hook', 'private_address'],
    ['a loopback address', 'https://loopback.example.com/hook', 'private_address'],
    ['the cloud metadata address', 'https://metadata.example.com/hook', 'private_address'],
    ['a link-local address', 'https://linklocal.example.com/hook', 'private_address'],
    ['a private address literal', 'https://10.1.2.3/hook', 'private_address'],
    ['an unresolvable host', 'https://missing.example.com/hook', 'unresolvable'],
    ['credentials', 'https://user:pass@hooks.example.com/hook', 'credentials'],
    ['a non-443 port', 'https://hooks.example.com:8443/hook', 'port'],
    ['a fragment', 'https://hooks.example.com/hook#section', 'invalid'],
    ['a malformed url', 'not a url', 'invalid'],
  ])('SEG-12 %s answers URL_BLOCKED with the reason', async (_label, url, reason) => {
    const app = buildApp();
    const owner = await signUp(app);

    const response = await create(
      app,
      owner.body.organization.id,
      owner.cookie,
      validBody({ url }),
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'URL_BLOCKED', details: { reason } });
  });

  it('SEG-12 a url over 2,048 characters answers VALIDATION_FAILED', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const url = `https://hooks.example.com/${'a'.repeat(2048)}`;

    const response = await create(
      app,
      owner.body.organization.id,
      owner.cookie,
      validBody({ url }),
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it.each([
    ['an empty list', { events: [] }],
    ['an unknown event', { events: ['conversation.exploded'] }],
    ['webhook.test', { events: ['webhook.test'] }],
    ['a missing list', { events: undefined }],
    ['a blank description', { description: '   ' }],
  ])('RF-HOOK-01 %s answers VALIDATION_FAILED', async (_label, overrides) => {
    const app = buildApp();
    const owner = await signUp(app);

    const response = await create(
      app,
      owner.body.organization.id,
      owner.cookie,
      validBody(overrides),
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-HOOK-01 repeated events are stored once', async () => {
    const app = buildApp();
    const owner = await signUp(app);

    const response = await create(
      app,
      owner.body.organization.id,
      owner.cookie,
      validBody({ events: ['message.created', 'message.created'] }),
    );

    expect((response.body as CreatedBody).endpoint.events).toEqual(['message.created']);
  });

  it('RN-07 the second endpoint on Free answers PLAN_LIMIT_REACHED with resource webhookEndpoints', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await create(app, orgId, owner.cookie, validBody());

    const response = await create(app, orgId, owner.cookie, validBody());

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'webhookEndpoints', limit: limitsFor('free').webhookEndpoints, used: 1 },
    });
  });

  it('RN-07 the sixth endpoint on Pro answers PLAN_LIMIT_REACHED, inactive endpoints included', async () => {
    const app = buildApp();
    const owner = await proOwner(app);
    const limit = limitsFor('pro').webhookEndpoints;
    for (let index = 0; index < limit; index += 1) {
      const created = await create(app, owner.orgId, owner.cookie, validBody());
      expect(created.status).toBe(201);
    }
    const first = await request(app).get(webhooksUrl(owner.orgId)).set('Cookie', owner.cookie);
    const { items } = first.body as { items: EndpointBody[] };
    await patch(app, owner.orgId, only(items).id, owner.cookie, { isActive: false });

    const response = await create(app, owner.orgId, owner.cookie, validBody());

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'webhookEndpoints', limit, used: limit },
    });
  });

  it('RN-07 parallel creations never pass the limit', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const responses = await Promise.all(
      Array.from({ length: 4 }, () => create(app, orgId, owner.cookie, validBody())),
    );

    expect(responses.filter(({ status }) => status === 201)).toHaveLength(1);
    expect(responses.filter(({ status }) => status === 422)).toHaveLength(3);
    const rows = await sharedDb()
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.organizationId, orgId));
    expect(rows).toHaveLength(1);
  });

  it('audits carry the event names only, never the url or the secret', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const response = await create(app, orgId, owner.cookie, validBody());

    const { secret } = response.body as CreatedBody;
    const audit = only(await eventsOf(orgId, 'webhook.created'));
    expect(audit.metadata).toEqual({ events: ['conversation.created', 'message.created'] });
    expect(JSON.stringify(audit)).not.toContain(secret);
    expect(JSON.stringify(audit)).not.toContain('hooks.example.com');
  });
});

describe('PATCH /api/orgs/:orgId/webhooks/:id', () => {
  const createdEndpoint = async (app: Express) => {
    const owner = await proOwner(app);
    const response = await create(app, owner.orgId, owner.cookie, validBody());
    return { ...owner, id: (response.body as CreatedBody).endpoint.id };
  };

  it('RF-HOOK-07 changing the url runs the check again', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);

    const blocked = await patch(app, orgId, id, cookie, {
      url: 'https://internal.example.com/hook',
    });
    const allowed = await patch(app, orgId, id, cookie, {
      url: 'https://hooks.example.com/other',
    });

    expect(blocked.status).toBe(400);
    expect(blocked.body).toMatchObject({
      code: 'URL_BLOCKED',
      details: { reason: 'private_address' },
    });
    expect(allowed.status).toBe(200);
    expect((await storedEndpoint(id)).url).toBe('https://hooks.example.com/other');
  });

  it('SEG-12 a changed url is stored normalized', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);

    await patch(app, orgId, id, cookie, { url: 'https://Hooks.Example.com:443/Other' });

    expect((await storedEndpoint(id)).url).toBe('https://hooks.example.com/Other');
  });

  it('RF-HOOK-07 edits the description, the events and the active flag', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);

    const response = await patch(app, orgId, id, cookie, {
      description: 'Handoff alerts',
      events: ['conversation.handoff_requested'],
      isActive: false,
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      description: 'Handoff alerts',
      events: ['conversation.handoff_requested'],
      isActive: false,
      disabledReason: null,
    });
    const cleared = await patch(app, orgId, id, cookie, { description: null });
    expect(cleared.body).toMatchObject({ description: null });
  });

  it('RF-HOOK-07 re-enabling clears failing_since and the disabled reason', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);
    await sharedDb()
      .update(webhookEndpoints)
      .set({ isActive: false, disabledReason: 'failing', failingSince: new Date('2026-05-01') })
      .where(eq(webhookEndpoints.id, id));

    const response = await patch(app, orgId, id, cookie, { isActive: true });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      isActive: true,
      disabledReason: null,
      failingSince: null,
    });
    const stored = await storedEndpoint(id);
    expect(stored).toMatchObject({ isActive: true, disabledReason: null, failingSince: null });
  });

  it('RF-HOOK-07 a manual disable leaves the disabled reason empty', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);

    const response = await patch(app, orgId, id, cookie, { isActive: false });

    expect(response.body).toMatchObject({ isActive: false, disabledReason: null });
  });

  it('RF-HOOK-07 an unknown event answers VALIDATION_FAILED and nothing changes', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);

    const response = await patch(app, orgId, id, cookie, { events: ['webhook.test'] });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await storedEndpoint(id)).events).toEqual(['conversation.created', 'message.created']);
  });

  it('audits carry the changed field names only', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);

    await patch(app, orgId, id, cookie, {
      url: 'https://hooks.example.com/renamed',
      isActive: false,
    });

    const audit = only(await eventsOf(orgId, 'webhook.updated'));
    expect(audit.metadata).toEqual({ fields: ['url', 'isActive'] });
    expect(JSON.stringify(audit)).not.toContain('renamed');
  });

  it('reports the latest delivery of an endpoint', async () => {
    const app = buildApp();
    const { orgId, cookie, id } = await createdEndpoint(app);
    const lastAttemptAt = new Date('2026-05-02T10:00:00.000Z');
    await sharedDb()
      .insert(webhookDeliveries)
      .values([
        buildWebhookDelivery(orgId, id, { createdAt: new Date('2026-05-01T10:00:00.000Z') }),
        buildWebhookDelivery(orgId, id, {
          createdAt: new Date('2026-05-02T09:00:00.000Z'),
          status: 'failed',
          lastAttemptAt,
        }),
      ]);

    const response = await readOne(app, orgId, id, cookie);

    expect(response.body).toMatchObject({
      lastDelivery: { status: 'failed', at: lastAttemptAt.toISOString() },
    });
  });
});

describe('POST /api/orgs/:orgId/webhooks/:id/rotate-secret', () => {
  it('RF-HOOK-01 rotate returns a new secret and the old one no longer signs', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const created = (await create(app, orgId, owner.cookie, validBody())).body as CreatedBody;

    const response = await post(
      app,
      owner.cookie,
      webhooksUrl(orgId, `/${created.endpoint.id}/rotate-secret`),
    );

    expect(response.status).toBe(200);
    const { secret } = response.body as { secret: string };
    expect(secret).toMatch(/^whsec_/);
    expect(secret).not.toBe(created.secret);
    const stored = await storedEndpoint(created.endpoint.id);
    expect(secretBox().open(stored.secretEncrypted, created.endpoint.id)).toBe(secret);
    expect(JSON.stringify(await eventsOf(orgId, 'webhook.secret_rotated'))).not.toContain(secret);
    expect(await eventsOf(orgId, 'webhook.secret_rotated')).toHaveLength(1);
  });
});

describe('DELETE /api/orgs/:orgId/webhooks/:id', () => {
  it('RF-HOOK-01 delete removes the endpoint and its deliveries', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const created = (await create(app, orgId, owner.cookie, validBody())).body as CreatedBody;
    const id = created.endpoint.id;
    await sharedDb()
      .insert(webhookDeliveries)
      .values([buildWebhookDelivery(orgId, id), buildWebhookDelivery(orgId, id)]);

    const response = await request(app)
      .delete(webhooksUrl(orgId, `/${id}`))
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie);

    expect(response.status).toBe(204);
    expect(
      await sharedDb().select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)),
    ).toHaveLength(0);
    expect(
      await sharedDb().select().from(webhookDeliveries).where(eq(webhookDeliveries.endpointId, id)),
    ).toHaveLength(0);
    expect(only(await eventsOf(orgId, 'webhook.deleted')).metadata).toEqual({});
    expect((await readOne(app, orgId, id, owner.cookie)).status).toBe(404);
  });
});

describe('webhook routes access', () => {
  const ROUTES = (orgId: string, id: string) =>
    [
      ['get', webhooksUrl(orgId)],
      ['post', webhooksUrl(orgId)],
      ['get', webhooksUrl(orgId, `/${id}`)],
      ['patch', webhooksUrl(orgId, `/${id}`)],
      ['delete', webhooksUrl(orgId, `/${id}`)],
      ['post', webhooksUrl(orgId, `/${id}/rotate-secret`)],
    ] as const;

  const call = (
    app: Express,
    cookie: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    url: string,
  ) => request(app)[method](url).set('Origin', webOrigin).set('Cookie', cookie).send(validBody());

  it('SEG-02 agents get 403 on every route and admins are allowed', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const created = (await create(app, orgId, owner.cookie, validBody())).body as CreatedBody;
    const roles: Role[] = ['agent', 'admin'];
    const [agent, admin] = await Promise.all(roles.map((role) => createAccount(app, orgId, role)));

    for (const [method, url] of ROUTES(orgId, created.endpoint.id)) {
      const asAgent = await call(app, agent?.cookie ?? '', method, url);
      expect(asAgent.status, `${method} ${url}`).toBe(403);
      expect(asAgent.body).toMatchObject({ code: 'FORBIDDEN' });
    }
    const asAdmin = await call(app, admin?.cookie ?? '', 'get', webhooksUrl(orgId));
    expect(asAdmin.status).toBe(200);
  });

  it('RN-25 every webhook route answers DEMO_READ_ONLY for the owner of the demo organization', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const created = (await create(app, orgId, owner.cookie, validBody())).body as CreatedBody;
    await sharedDb().update(organizations).set({ isDemo: true }).where(eq(organizations.id, orgId));

    for (const [method, url] of ROUTES(orgId, created.endpoint.id)) {
      const response = await call(app, owner.cookie, method, url);
      expect(response.status, `${method} ${url}`).toBe(403);
      expect(response.body).toMatchObject({ code: 'DEMO_READ_ONLY' });
    }
  });

  it('RN-01 an endpoint of another organization is invisible to the list', async () => {
    const app = buildApp();
    const owner = await signUp(app);
    const other = await signUp(app);
    await sharedDb()
      .insert(webhookEndpoints)
      .values(buildWebhookEndpoint(other.body.organization.id));

    const response = await request(app)
      .get(webhooksUrl(owner.body.organization.id))
      .set('Cookie', owner.cookie);

    expect(response.body).toEqual({ items: [] });
  });
});
