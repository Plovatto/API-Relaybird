import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { beforeAll, describe, expect, it } from 'vitest';
import { WIDGET_DEFAULTS, WIDGET_LIMITS } from '../../../src/config/widget.js';
import {
  auditEvents,
  organizations,
  visitors,
  widgetSettings,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import { buildVisitor } from '../../helpers/widget-rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

const KEY_PATTERN = /^pk_live_[0-9A-Za-z]{24}$/;

const validBody = () => ({
  color: '#0f766e',
  position: 'left',
  launcherLabel: 'Ask us',
  allowedDomains: ['example.com', '*.shop.example.com'],
  testMode: false,
  hideBadge: false,
});

const spy = createRealtimeSpy();

let app: TestApp;

const widgetUrl = (orgId: string) => `/api/orgs/${orgId}/widget`;

const read = (account: TestAccount, orgId = account.organizationId) =>
  request(app).get(widgetUrl(orgId)).set('Cookie', account.cookie);

const save = (account: TestAccount, body: object, orgId = account.organizationId) =>
  request(app)
    .put(widgetUrl(orgId))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const rotate = (account: TestAccount, orgId = account.organizationId) =>
  request(app)
    .post(`${widgetUrl(orgId)}/rotate-key`)
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie);

const memberWithRole = (organizationId: string, role: Role) =>
  createAccount(app, organizationId, role);

const setPlan = (organizationId: string, plan: 'free' | 'pro') =>
  sharedDb().update(organizations).set({ plan }).where(eq(organizations.id, organizationId));

const storedSettings = async (organizationId: string) =>
  only(
    await sharedDb()
      .select()
      .from(widgetSettings)
      .where(eq(widgetSettings.organizationId, organizationId)),
  );

const auditOf = (organizationId: string, type: 'widget.updated' | 'widget.key_rotated') =>
  sharedDb()
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.type, type)));

const seeVisitor = (organizationId: string, lastOrigin: string | null, lastSeenAt: string) =>
  sharedDb()
    .insert(visitors)
    .values(buildVisitor(organizationId, { lastOrigin, lastSeenAt: new Date(lastSeenAt) }));

beforeAll(() => {
  app = buildTestApp({ realtime: spy.realtime });
});

describe('widget settings', () => {
  it('RF-WID-08 an organization without a row gets defaults on the first read and the same key afterwards', async () => {
    const owner = await createAccount(app);
    await sharedDb()
      .delete(widgetSettings)
      .where(eq(widgetSettings.organizationId, owner.organizationId));

    const first = await read(owner);
    const second = await read(owner);

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      color: WIDGET_DEFAULTS.color,
      allowedDomains: [],
      installations: [],
    });
    expect((first.body as { publicKey: string }).publicKey).toMatch(KEY_PATTERN);
    expect(second.body).toEqual(first.body);
  });

  it('RF-WID-08 an organization without a row can save settings straight away', async () => {
    const owner = await createAccount(app);
    await sharedDb()
      .delete(widgetSettings)
      .where(eq(widgetSettings.organizationId, owner.organizationId));

    const response = await save(owner, validBody());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject(validBody());
  });

  it('RF-WID-08 saves every field, returns it and keeps the public key', async () => {
    const owner = await createAccount(app);
    const before = await storedSettings(owner.organizationId);

    const saved = await save(owner, validBody());
    const reread = await read(owner);

    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ ...validBody(), publicKey: before.publicKey, installations: [] });
    expect(reread.body).toEqual(saved.body);
  });

  it('RF-WID-08 a null launcher label shows the default and a color in capitals is lowercased', async () => {
    const owner = await createAccount(app);

    const response = await save(owner, {
      ...validBody(),
      launcherLabel: null,
      color: '  #0F766E ',
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ launcherLabel: null, color: '#0f766e' });
  });

  it('RF-WID-08 an admin reads and saves the settings', async () => {
    const owner = await createAccount(app);
    const admin = await memberWithRole(owner.organizationId, 'admin');

    const saved = await save(admin, validBody());
    const reread = await read(admin);

    expect(saved.status).toBe(200);
    expect(reread.body).toMatchObject(validBody());
  });

  it.each([
    ['a color without the hash', { color: '2563eb' }],
    ['a short color', { color: '#fff' }],
    ['a color that is not hex', { color: '#gggggg' }],
    ['an unknown side', { position: 'center' }],
    ['an empty launcher label', { launcherLabel: '   ' }],
    [
      `a launcher label over ${String(WIDGET_LIMITS.launcherLabelMaxLength)} characters`,
      { launcherLabel: 'x'.repeat(WIDGET_LIMITS.launcherLabelMaxLength + 1) },
    ],
    ['a missing test mode flag', { testMode: undefined }],
    ['a non-boolean badge flag', { hideBadge: 'yes' }],
    ['domains that are not a list', { allowedDomains: 'example.com' }],
  ])('RF-WID-08 rejects %s with VALIDATION_FAILED', async (_name, change) => {
    const owner = await createAccount(app);

    const response = await save(owner, { ...validBody(), ...change });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-WID-08 accepts a launcher label at the maximum length', async () => {
    const owner = await createAccount(app);

    const response = await save(owner, {
      ...validBody(),
      launcherLabel: 'x'.repeat(WIDGET_LIMITS.launcherLabelMaxLength),
    });

    expect(response.status).toBe(200);
  });

  it('RF-WID-08 stores domains lowercased, converted from IDN and without duplicates', async () => {
    const owner = await createAccount(app);

    const response = await save(owner, {
      ...validBody(),
      allowedDomains: ['Example.COM', 'münchen.de', 'example.com', '*.Shop.example.com'],
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      allowedDomains: ['example.com', 'xn--mnchen-3ya.de', '*.shop.example.com'],
    });
    expect((await storedSettings(owner.organizationId)).allowedDomains).toEqual([
      'example.com',
      'xn--mnchen-3ya.de',
      '*.shop.example.com',
    ]);
  });

  it('RF-WID-08 an empty domain list is accepted and means the widget runs nowhere', async () => {
    const owner = await createAccount(app);
    await save(owner, validBody());

    const response = await save(owner, { ...validBody(), allowedDomains: [] });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ allowedDomains: [] });
  });

  it('RF-WID-08 accepts 10 domains and rejects 11', async () => {
    const owner = await createAccount(app);
    const domains = (count: number) =>
      Array.from({ length: count }, (_, index) => `site-${String(index)}.example.com`);

    const accepted = await save(owner, {
      ...validBody(),
      allowedDomains: domains(WIDGET_LIMITS.maxAllowedDomains),
    });
    const rejected = await save(owner, {
      ...validBody(),
      allowedDomains: domains(WIDGET_LIMITS.maxAllowedDomains + 1),
    });

    expect(accepted.status).toBe(200);
    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it.each([
    ['a scheme', 'https://example.com'],
    ['a path', 'example.com/pricing'],
    ['a port', 'example.com:8080'],
    ['a single label', 'intranet'],
    ['an IP address', '10.0.0.1'],
    ['an empty entry', ''],
  ])('RF-WID-08 rejects a domain with %s and names the entry', async (_name, entry) => {
    const owner = await createAccount(app);

    const response = await save(owner, {
      ...validBody(),
      allowedDomains: ['example.com', entry],
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: { 'allowedDomains.1': expect.any(Array) as unknown } },
    });
    expect((await storedSettings(owner.organizationId)).allowedDomains).toEqual([]);
  });

  it('RF-WID-08 localhost is accepted only in test mode', async () => {
    const owner = await createAccount(app);
    const local = { ...validBody(), allowedDomains: ['localhost:3000', '127.0.0.1'] };

    const refused = await save(owner, { ...local, testMode: false });
    const accepted = await save(owner, { ...local, testMode: true });
    const refusedAgain = await save(owner, { ...local, testMode: false });

    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: { 'allowedDomains.0': expect.any(Array) as unknown } },
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({
      allowedDomains: ['localhost:3000', '127.0.0.1'],
      testMode: true,
    });
    expect(refusedAgain.status).toBe(400);
  });

  it('RF-WID-08 the Free plan cannot hide the badge', async () => {
    const owner = await createAccount(app);

    const response = await save(owner, { ...validBody(), hideBadge: true });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { resource: 'widgetBadge' },
    });
    expect((await storedSettings(owner.organizationId)).hideBadge).toBe(false);
  });

  it('RF-WID-08 the Pro plan can hide and show the badge', async () => {
    const owner = await createAccount(app);
    await setPlan(owner.organizationId, 'pro');

    const hidden = await save(owner, { ...validBody(), hideBadge: true });
    const shown = await save(owner, { ...validBody(), hideBadge: false });

    expect(hidden.status).toBe(200);
    expect(hidden.body).toMatchObject({ hideBadge: true });
    expect(shown.body).toMatchObject({ hideBadge: false });
  });

  it('RF-ORG-11 an update audits widget.updated with the changed field names only', async () => {
    const owner = await createAccount(app);

    await save(owner, validBody());

    const events = await auditOf(owner.organizationId, 'widget.updated');
    const event = only(events);
    expect(event.actorUserId).toBe(owner.userId);
    expect(event.targetType).toBe('widget_settings');
    expect(event.targetId).toBe(owner.organizationId);
    expect(event.metadata).toEqual({
      changed: ['color', 'position', 'launcherLabel', 'allowedDomains'],
    });
    expect(JSON.stringify(event.metadata)).not.toContain('example.com');
    expect(JSON.stringify(event.metadata)).not.toContain('Ask us');
  });

  it('RF-ORG-11 saving the same values again records nothing new', async () => {
    const owner = await createAccount(app);
    await save(owner, validBody());

    await save(owner, validBody());

    expect(await auditOf(owner.organizationId, 'widget.updated')).toHaveLength(1);
  });

  it('RF-ORG-11 a rejected update records nothing', async () => {
    const owner = await createAccount(app);

    await save(owner, { ...validBody(), hideBadge: true });
    await save(owner, { ...validBody(), color: 'red' });

    expect(await auditOf(owner.organizationId, 'widget.updated')).toHaveLength(0);
  });
});

describe('widget public key rotation', () => {
  it('RF-WID-09 rotating returns a new key, stores it and keeps the other settings', async () => {
    const owner = await createAccount(app);
    await save(owner, validBody());
    const before = await storedSettings(owner.organizationId);

    const response = await rotate(owner);

    const after = await storedSettings(owner.organizationId);
    expect(response.status).toBe(200);
    expect(after.publicKey).toMatch(KEY_PATTERN);
    expect(after.publicKey).not.toBe(before.publicKey);
    expect(response.body).toEqual({
      ...validBody(),
      publicKey: after.publicKey,
      installations: [],
    });
    expect((await read(owner)).body).toMatchObject({ publicKey: after.publicKey });
  });

  it('RF-WID-09 rotating disconnects the visitor sockets of that organization only', async () => {
    const owner = await createAccount(app);
    const other = await createAccount(app);
    const calls = spy.visitorDisconnections.length;

    await rotate(owner);

    expect(spy.visitorDisconnections.slice(calls)).toEqual([owner.organizationId]);
    expect(other.organizationId).not.toBe(owner.organizationId);
  });

  it('RF-WID-09 saving the settings does not disconnect visitors', async () => {
    const owner = await createAccount(app);
    const calls = spy.visitorDisconnections.length;

    await save(owner, validBody());

    expect(spy.visitorDisconnections).toHaveLength(calls);
  });

  it('RF-WID-09 rotating audits widget.key_rotated without any key in the event', async () => {
    const owner = await createAccount(app);
    const before = await storedSettings(owner.organizationId);

    await rotate(owner);

    const after = await storedSettings(owner.organizationId);
    const event = only(await auditOf(owner.organizationId, 'widget.key_rotated'));
    expect(event.actorUserId).toBe(owner.userId);
    expect(event.targetId).toBe(owner.organizationId);
    expect(event.metadata).toEqual({});
    const serialized = JSON.stringify(event);
    expect(serialized).not.toContain(before.publicKey);
    expect(serialized).not.toContain(after.publicKey);
  });

  it('RF-WID-09 two rotations give two different keys', async () => {
    const owner = await createAccount(app);

    const first = await rotate(owner);
    const second = await rotate(owner);

    expect((first.body as { publicKey: string }).publicKey).not.toBe(
      (second.body as { publicKey: string }).publicKey,
    );
    expect(await auditOf(owner.organizationId, 'widget.key_rotated')).toHaveLength(2);
  });
});

describe('widget installations', () => {
  it('RF-WID-12 lists the distinct origins by latest visit, newest first', async () => {
    const owner = await createAccount(app);
    await seeVisitor(owner.organizationId, 'https://a.example.com', '2026-06-01T10:00:00.000Z');
    await seeVisitor(owner.organizationId, 'https://a.example.com', '2026-06-03T10:00:00.000Z');
    await seeVisitor(owner.organizationId, 'https://b.example.com', '2026-06-02T10:00:00.000Z');
    await seeVisitor(owner.organizationId, null, '2026-06-09T10:00:00.000Z');

    const response = await read(owner);

    expect(response.body).toMatchObject({
      installations: [
        { origin: 'https://a.example.com', lastSeenAt: '2026-06-03T10:00:00.000Z' },
        { origin: 'https://b.example.com', lastSeenAt: '2026-06-02T10:00:00.000Z' },
      ],
    });
  });

  it('RF-WID-12 lists at most 5 origins', async () => {
    const owner = await createAccount(app);
    for (let day = 1; day <= 7; day += 1) {
      await seeVisitor(
        owner.organizationId,
        `https://site-${String(day)}.example.com`,
        `2026-06-0${String(day)}T10:00:00.000Z`,
      );
    }

    const response = await read(owner);

    const origins = (response.body as { installations: { origin: string }[] }).installations.map(
      ({ origin }) => origin,
    );
    expect(origins).toEqual([
      'https://site-7.example.com',
      'https://site-6.example.com',
      'https://site-5.example.com',
      'https://site-4.example.com',
      'https://site-3.example.com',
    ]);
  });

  it('RF-WID-12 never lists the origins of another organization', async () => {
    const owner = await createAccount(app);
    const other = await createAccount(app);
    await seeVisitor(other.organizationId, 'https://other.example.com', '2026-06-01T10:00:00.000Z');

    const response = await read(owner);

    expect(response.body).toMatchObject({ installations: [] });
  });

  it('RF-WID-12 saving returns the installations too', async () => {
    const owner = await createAccount(app);
    await seeVisitor(owner.organizationId, 'https://a.example.com', '2026-06-01T10:00:00.000Z');

    const response = await save(owner, validBody());

    expect(response.body).toMatchObject({
      installations: [{ origin: 'https://a.example.com', lastSeenAt: '2026-06-01T10:00:00.000Z' }],
    });
  });
});

describe('widget access control', () => {
  it('SEG-02 agents get 403 on every widget route', async () => {
    const owner = await createAccount(app);
    const agent = await memberWithRole(owner.organizationId, 'agent');

    const responses = await Promise.all([read(agent), save(agent, validBody()), rotate(agent)]);

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    }
    expect((await storedSettings(owner.organizationId)).color).toBe(WIDGET_DEFAULTS.color);
  });

  it('RN-01 another organization widget answers NOT_FOUND on every route', async () => {
    const owner = await createAccount(app);
    const outsider = await createAccount(app);
    const before = await storedSettings(owner.organizationId);

    const responses = await Promise.all([
      read(outsider, owner.organizationId),
      save(outsider, validBody(), owner.organizationId),
      rotate(outsider, owner.organizationId),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(await storedSettings(owner.organizationId)).toEqual(before);
  });

  it('RN-01 an unknown organization answers NOT_FOUND', async () => {
    const owner = await createAccount(app);

    const response = await read(owner, uuidv7());

    expect(response.status).toBe(404);
  });

  it('SEG-02 an unauthenticated call answers UNAUTHENTICATED', async () => {
    const owner = await createAccount(app);

    const response = await request(app).get(widgetUrl(owner.organizationId));

    expect(response.status).toBe(401);
  });
});
