import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  auditEvents,
  memberships,
  organizations,
  type AuditEventType,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { buildAuditEvent } from '../../helpers/audit-rows.js';
import { signUp, TEST_PASSWORD } from '../../helpers/auth.js';
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface AuditItem {
  id: string;
  type: AuditEventType;
  actor: { id: string; name: string } | null;
  ip: string | null;
  createdAt: string;
}

interface AuditPage {
  items: AuditItem[];
  nextCursor: string | null;
}

const NOW = new Date('2026-06-01T10:00:00.000Z');

const getAudit = (app: TestApp, orgId: string, cookie: string, query = '') =>
  request(app).get(`/api/orgs/${orgId}/audit${query}`).set('Cookie', cookie);

const asPage = (response: request.Response): AuditPage => response.body as AuditPage;

const postLogin = (app: TestApp, email: string, password: string) =>
  request(app).post('/api/auth/login').set('Origin', webOrigin).send({ email, password });

const addMember = async (app: TestApp, organizationId: string, role: Role) => {
  const member = await signUp(app);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organizationId, member.body.user.id, role));
  return member;
};

const eventsOf = (userId: string, type: AuditEventType) =>
  sharedDb()
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.actorUserId, userId), eq(auditEvents.type, type)));

describe('audit log writing on login', () => {
  it('RF-ORG-11 records a login with actor, IP and date in each of the user organizations', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const user = await signUp(app);
    const second = buildOrganization();
    const deleted = buildOrganization({ deletedAt: NOW });
    await sharedDb().insert(organizations).values([second, deleted]);
    await sharedDb()
      .insert(memberships)
      .values([
        buildMembership(second.id, user.body.user.id, 'agent'),
        buildMembership(deleted.id, user.body.user.id, 'owner'),
      ]);

    const response = await postLogin(app, user.body.user.email, TEST_PASSWORD);

    expect(response.status).toBe(200);
    const rows = await eventsOf(user.body.user.id, 'auth.login');
    expect(rows.map((row) => row.organizationId).sort()).toEqual(
      [user.body.organization.id, second.id].sort(),
    );
    for (const row of rows) {
      expect(row.createdAt).toEqual(NOW);
      expect(row.ip).toContain('127.0.0.1');
    }
  });

  it('RF-ORG-11 records the failed login of an existing user', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const user = await signUp(app);

    const response = await postLogin(app, user.body.user.email, 'wrong-password-123');

    expect(response.status).toBe(401);
    const rows = await eventsOf(user.body.user.id, 'auth.login_failed');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ organizationId: user.body.organization.id });
    expect(rows[0]?.ip).toContain('127.0.0.1');
  });

  it('RF-ORG-11 a failed login for an unknown email records nothing', async () => {
    const app = buildTestApp();
    const before = await sharedDb()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.type, 'auth.login_failed'));

    const response = await postLogin(app, 'nobody-here@example.com', 'wrong-password-123');

    expect(response.status).toBe(401);
    const after = await sharedDb()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.type, 'auth.login_failed'));
    expect(after).toHaveLength(before.length);
  });
});

describe('GET /api/orgs/:orgId/audit', () => {
  it('RF-ORG-11 the owner sees the login of a member with actor name, IP and date', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const agent = await addMember(app, owner.body.organization.id, 'agent');
    await postLogin(app, agent.body.user.email, TEST_PASSWORD);

    const response = await getAudit(
      app,
      owner.body.organization.id,
      owner.cookie,
      '?type=auth.login',
    );

    expect(response.status).toBe(200);
    const login = asPage(response).items.find((item) => item.actor?.id === agent.body.user.id);
    expect(login).toMatchObject({
      type: 'auth.login',
      actor: { id: agent.body.user.id, name: agent.body.user.name },
      createdAt: NOW.toISOString(),
    });
    expect(login?.ip).toContain('127.0.0.1');
    expect(JSON.stringify(response.body)).not.toContain(agent.body.user.email);
  });

  it('RF-ORG-11 an admin can read the audit log', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await addMember(app, owner.body.organization.id, 'admin');

    const response = await getAudit(app, owner.body.organization.id, admin.cookie);

    expect(response.status).toBe(200);
  });

  it('RF-ORG-11 an event without actor is returned with a null actor', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    await sharedDb()
      .insert(auditEvents)
      .values(
        buildAuditEvent(owner.body.organization.id, { actorUserId: null, type: 'member.removed' }),
      );

    const response = await getAudit(
      app,
      owner.body.organization.id,
      owner.cookie,
      '?type=member.removed',
    );

    expect(asPage(response).items).toHaveLength(1);
    expect(asPage(response).items[0]).toMatchObject({ actor: null });
  });

  it('RF-ORG-11 filters by type', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await sharedDb()
      .insert(auditEvents)
      .values([
        buildAuditEvent(orgId, { type: 'invite.created' }),
        buildAuditEvent(orgId, { type: 'member.left' }),
      ]);

    const response = await getAudit(app, orgId, owner.cookie, '?type=invite.created');

    expect(asPage(response).items.map((item) => item.type)).toEqual(['invite.created']);
  });

  it('RF-ORG-11 filters by date range', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const dates = ['2026-01-01', '2026-02-01', '2026-03-01'].map(
      (day) => new Date(`${day}T00:00:00.000Z`),
    );
    await sharedDb()
      .insert(auditEvents)
      .values(dates.map((createdAt) => buildAuditEvent(orgId, { type: 'member.left', createdAt })));

    const response = await getAudit(
      app,
      orgId,
      owner.cookie,
      '?type=member.left&from=2026-01-15T00:00:00.000Z&to=2026-02-15T00:00:00.000Z',
    );

    expect(asPage(response).items.map((item) => item.createdAt)).toEqual([
      '2026-02-01T00:00:00.000Z',
    ]);
  });

  it('RF-ORG-11 pagination returns every event once in created_at desc order', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const stamps = [5, 5, 4, 3, 3, 3, 2, 1, 1];
    await sharedDb()
      .insert(auditEvents)
      .values(
        stamps.map((minute) =>
          buildAuditEvent(orgId, {
            type: 'invite.revoked',
            createdAt: new Date(Date.UTC(2026, 2, 1, 0, minute)),
          }),
        ),
      );

    const seen: AuditItem[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `?type=invite.revoked&limit=4${cursor ? `&cursor=${cursor}` : ''}`;
      const page = asPage(await getAudit(app, orgId, owner.cookie, query));
      seen.push(...page.items);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(new Set(seen.map((item) => item.id)).size).toBe(stamps.length);
    const times = seen.map((item) => item.createdAt);
    expect(times).toEqual([...times].sort().reverse());
  });

  it('RF-ORG-11 an invalid cursor answers VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await getAudit(
      app,
      owner.body.organization.id,
      owner.cookie,
      '?cursor=not-a-cursor',
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-ORG-11 a limit over 100 answers VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await getAudit(app, owner.body.organization.id, owner.cookie, '?limit=101');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-02 an agent gets FORBIDDEN on the audit log', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const agent = await addMember(app, owner.body.organization.id, 'agent');

    const response = await getAudit(app, owner.body.organization.id, agent.cookie);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('SEG-02 the audit log requires a session', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await request(app).get(`/api/orgs/${owner.body.organization.id}/audit`);

    expect(response.status).toBe(401);
  });

  it("RN-01 another organization's audit log answers NOT_FOUND", async () => {
    const app = buildTestApp();
    const ownerA = await signUp(app);
    const ownerB = await signUp(app);

    const response = await getAudit(app, ownerB.body.organization.id, ownerA.cookie);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RN-01 events of organization B never appear in the list of organization A', async () => {
    const app = buildTestApp();
    const ownerA = await signUp(app);
    const ownerB = await signUp(app);
    const foreign = buildAuditEvent(ownerB.body.organization.id, { type: 'member.removed' });
    await sharedDb().insert(auditEvents).values(foreign);

    const response = await getAudit(app, ownerA.body.organization.id, ownerA.cookie, '?limit=100');

    expect(asPage(response).items.map((item) => item.id)).not.toContain(foreign.id);
  });
});
