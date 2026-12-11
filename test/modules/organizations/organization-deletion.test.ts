import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  auditEvents,
  memberships,
  organizations,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp, TEST_PASSWORD } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

const deleteOrganization = (
  app: TestApp,
  orgId: string,
  cookie: string,
  body: Record<string, unknown>,
) =>
  request(app)
    .delete(`/api/orgs/${orgId}`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send(body);

const signUpMemberOf = async (app: TestApp, organizationId: string, role: Role) => {
  const member = await signUp(app);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organizationId, member.body.user.id, role));
  return member;
};

const storedOrganization = async (id: string) =>
  only(await sharedDb().select().from(organizations).where(eq(organizations.id, id)));

describe('DELETE /api/orgs/:orgId', () => {
  it('RF-ORG-10 deletes the organization after the name and password check', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const { id, name } = owner.body.organization;

    const response = await deleteOrganization(app, id, owner.cookie, {
      name,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(204);
    expect((await storedOrganization(id)).deletedAt).toBeInstanceOf(Date);
  });

  it('RF-ORG-10 answers VALIDATION_FAILED when the name does not match and keeps the organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const { id, name } = owner.body.organization;

    const response = await deleteOrganization(app, id, owner.cookie, {
      name: name.toLowerCase(),
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await storedOrganization(id)).deletedAt).toBeNull();
  });

  it('RF-ORG-10 answers INVALID_CREDENTIALS for a wrong password and keeps the organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const { id, name } = owner.body.organization;

    const response = await deleteOrganization(app, id, owner.cookie, {
      name,
      password: 'wrong-password-123',
    });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await storedOrganization(id)).deletedAt).toBeNull();
  });

  it('RF-ORG-11 deleting an organization records org.deleted with actor and ip in the same transaction', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const { id, name } = owner.body.organization;

    await deleteOrganization(app, id, owner.cookie, { name, password: TEST_PASSWORD });

    const events = await sharedDb()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, id), eq(auditEvents.type, 'org.deleted')));
    expect(events).toHaveLength(1);
    expect(only(events)).toMatchObject({
      actorUserId: owner.body.user.id,
      metadata: {},
      ip: expect.any(String) as string,
    });
  });

  it('RF-ORG-11 a failed deletion records nothing', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const { id, name } = owner.body.organization;

    await deleteOrganization(app, id, owner.cookie, { name, password: 'wrong-password-123' });

    const events = await sharedDb()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, id), eq(auditEvents.type, 'org.deleted')));
    expect(events).toEqual([]);
  });

  it('RF-ORG-10 rejects a body without name or password', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await deleteOrganization(app, owner.body.organization.id, owner.cookie, {});

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-ORG-10 rejects an unauthenticated request', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await request(app)
      .delete(`/api/orgs/${owner.body.organization.id}`)
      .set('Origin', webOrigin)
      .send({ name: owner.body.organization.name, password: TEST_PASSWORD });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('RN-01 a deleted organization answers NOT_FOUND to all its members at once', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await signUpMemberOf(app, owner.body.organization.id, 'admin');
    const { id, name } = owner.body.organization;

    await deleteOrganization(app, id, owner.cookie, { name, password: TEST_PASSWORD });

    const asOwner = await request(app).get(`/api/orgs/${id}`).set('Cookie', owner.cookie);
    const asAdmin = await request(app).get(`/api/orgs/${id}`).set('Cookie', admin.cookie);
    const again = await deleteOrganization(app, id, owner.cookie, {
      name,
      password: TEST_PASSWORD,
    });
    const me = await request(app).get('/api/me').set('Cookie', admin.cookie);
    expect(asOwner.status).toBe(404);
    expect(asOwner.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(asAdmin.status).toBe(404);
    expect(again.status).toBe(404);
    expect(JSON.stringify(me.body)).not.toContain(id);
  });

  it('RN-04 a deleted organization no longer counts as owned by its owner', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const { id, name } = owner.body.organization;
    const blocked = await request(app)
      .delete('/api/me')
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .send({ password: TEST_PASSWORD });

    await deleteOrganization(app, id, owner.cookie, { name, password: TEST_PASSWORD });
    const allowed = await request(app)
      .delete('/api/me')
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .send({ password: TEST_PASSWORD });

    expect(blocked.status).toBe(403);
    expect(allowed.status).toBe(204);
  });

  it.each(['admin', 'agent'] as const)('SEG-02 %s gets FORBIDDEN', async (role) => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const member = await signUpMemberOf(app, owner.body.organization.id, role);
    const { id, name } = owner.body.organization;

    const response = await deleteOrganization(app, id, member.cookie, {
      name,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    expect((await storedOrganization(id)).deletedAt).toBeNull();
  });

  it('RN-01 a user outside the organization gets NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const stranger = await signUp(app);

    const response = await deleteOrganization(app, owner.body.organization.id, stranger.cookie, {
      name: owner.body.organization.name,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(404);
    expect((await storedOrganization(owner.body.organization.id)).deletedAt).toBeNull();
  });
});
