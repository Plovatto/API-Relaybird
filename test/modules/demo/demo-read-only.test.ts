import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_BLOCKED_PERMISSIONS } from '../../../src/config/demo.js';
import { organizations, sessions } from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import {
  ORG_ISOLATION_CASES,
  type OrgIsolationCase,
  type ResourceIds,
} from '../../fixtures/org-isolation-cases.js';
import { createAccount, sessionCookie, signUp, TEST_PASSWORD } from '../../helpers/auth.js';
import { seedDemoAccount } from '../../helpers/demo-rows.js';
import { callOperation, listOrgOperations, type OrgOperation } from '../../helpers/org-routes.js';

let app: Express;

beforeAll(() => {
  app = buildTestApp({}, { DEMO_ENABLED: 'true' });
});

const blockedCases = (): [string, OrgIsolationCase, OrgOperation][] =>
  listOrgOperations().flatMap((operation) => {
    const entry = ORG_ISOLATION_CASES[operation.key];
    const blocked =
      entry !== undefined &&
      ((entry.permission !== null && DEMO_BLOCKED_PERMISSIONS.has(entry.permission)) ||
        operation.key === 'POST /api/orgs/{orgId}/members/me/leave' ||
        operation.key === 'PATCH /api/orgs/{orgId}/members/me');
    return blocked ? [[operation.key, entry, operation]] : [];
  });

const ids = (): ResourceIds => ({
  memberId: uuidv7(),
  inviteId: uuidv7(),
  documentId: uuidv7(),
  faqEntryId: uuidv7(),
  conversationId: uuidv7(),
  exportId: uuidv7(),
  webhookEndpointId: uuidv7(),
});

const markDemo = (organizationId: string) =>
  sharedDb()
    .update(organizations)
    .set({ isDemo: true })
    .where(eq(organizations.id, organizationId));

describe('demo organization guard', () => {
  let ownerCookie = '';
  let organizationId = '';
  let regularCookie = '';
  let regularOrganizationId = '';

  beforeAll(async () => {
    const demoOwner = await signUp(app);
    ownerCookie = demoOwner.cookie;
    organizationId = demoOwner.body.organization.id;
    await markDemo(organizationId);
    const regularOwner = await signUp(app);
    regularCookie = regularOwner.cookie;
    regularOrganizationId = regularOwner.body.organization.id;
  });

  it('RN-25 the table of blocked routes is not empty', () => {
    expect(blockedCases().length).toBeGreaterThan(10);
  });

  it.each(blockedCases())(
    'RN-25 %s answers DEMO_READ_ONLY for an owner of the demo organization',
    async (_key, entry, operation) => {
      const response = await callOperation(
        app,
        ownerCookie,
        operation,
        organizationId,
        entry.call(ids()),
      );

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'DEMO_READ_ONLY' });
    },
  );

  it.each(blockedCases())(
    'RN-25 %s is not refused as read-only in a regular organization',
    async (_key, entry, operation) => {
      const response = await callOperation(
        app,
        regularCookie,
        operation,
        regularOrganizationId,
        entry.call(ids()),
      );

      expect(response.body).not.toMatchObject({ code: 'DEMO_READ_ONLY' });
    },
  );

  it('RN-25 an agent of the demo organization still gets FORBIDDEN', async () => {
    const agent = await createAccount(app, organizationId, 'agent');

    const response = await request(app)
      .patch(`/api/orgs/${organizationId}`)
      .set('Origin', webOrigin)
      .set('Cookie', agent.cookie)
      .send({ name: 'Renamed organization' });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('RN-25 reading the demo organization stays allowed', async () => {
    const response = await request(app)
      .get(`/api/orgs/${organizationId}`)
      .set('Cookie', ownerCookie);

    expect(response.status).toBe(200);
  });

  it('RN-25 a member of a regular organization can still leave it', async () => {
    const member = await createAccount(app, regularOrganizationId, 'agent');

    const response = await request(app)
      .post(`/api/orgs/${regularOrganizationId}/members/me/leave`)
      .set('Origin', webOrigin)
      .set('Cookie', member.cookie);

    expect(response.status).toBe(204);
  });
});

describe('demo user guard', () => {
  let cookie = '';
  let userId = '';

  beforeAll(async () => {
    const seeded = await seedDemoAccount(sharedDb());
    userId = seeded.userId;
    const response = await request(app).post('/api/auth/demo').set('Origin', webOrigin);
    cookie = sessionCookie(response).split(';')[0] ?? '';
  });

  const asDemo = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
    const call = request(app)[method](path).set('Origin', webOrigin).set('Cookie', cookie);
    return body ? call.send(body) : call;
  };

  it.each([
    [
      'post',
      '/api/me/password',
      { currentPassword: TEST_PASSWORD, newPassword: 'Another-Pass-77x' },
    ],
    ['post', '/api/me/recovery-codes', { password: TEST_PASSWORD }],
    ['delete', '/api/me', { password: TEST_PASSWORD }],
    ['delete', '/api/me/sessions', undefined],
    ['delete', `/api/me/sessions/${uuidv7()}`, undefined],
    ['post', '/api/orgs', { name: 'Another studio' }],
    ['post', '/api/invites/some-token/accept', undefined],
    ['patch', '/api/me', { name: 'New Name' }],
    ['get', '/api/me/export', undefined],
  ] as const)('RF-UI-06 the demo user cannot %s %s', async (method, path, body) => {
    const response = await asDemo(method, path, body);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'DEMO_READ_ONLY' });
  });

  it('RF-UI-06 PATCH /api/me with a theme succeeds for the demo user', async () => {
    const response = await asDemo('patch', '/api/me', { theme: 'dark' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ user: { theme: 'dark' } });
  });

  it('RF-UI-06 the demo user sees only the current session', async () => {
    await sharedDb()
      .insert(sessions)
      .values({
        id: uuidv7(),
        userId,
        tokenHash: `other-demo-${uuidv7()}`,
        ip: '203.0.113.0',
        createdAt: new Date(),
        lastUsedAt: new Date(),
        expiresAt: new Date(Date.now() + 3_600_000),
      });

    const response = await request(app).get('/api/me/sessions').set('Cookie', cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ items: [{ current: true }] });
    expect((response.body as { items: unknown[] }).items).toHaveLength(1);
  });

  it('RF-UI-06 logout stays allowed for the demo user', async () => {
    const response = await asDemo('post', '/api/auth/logout');

    expect(response.status).toBe(204);
  });
});
