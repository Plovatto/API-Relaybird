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
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

const transfer = (app: TestApp, orgId: string, cookie: string, body: Record<string, unknown>) =>
  request(app)
    .post(`/api/orgs/${orgId}/transfer-ownership`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send(body);

const signUpMemberOf = async (app: TestApp, organizationId: string, role: Role) => {
  const member = await signUp(app);
  const membership = buildMembership(organizationId, member.body.user.id, role);
  await sharedDb().insert(memberships).values(membership);
  return { ...member, membershipId: membership.id };
};

const rolesOf = async (organizationId: string) =>
  (
    await sharedDb()
      .select()
      .from(memberships)
      .where(eq(memberships.organizationId, organizationId))
  )
    .map((row) => ({ id: row.id, role: row.role }))
    .sort((a, b) => a.id.localeCompare(b.id));

const ownerMembershipId = async (userId: string, organizationId: string) =>
  only(
    await sharedDb()
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.organizationId, organizationId))),
  ).id;

describe('POST /api/orgs/:orgId/transfer-ownership', () => {
  it('RF-ORG-09 transfers ownership to an admin and the old owner becomes admin', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const ownerMembership = await ownerMembershipId(owner.body.user.id, orgId);

    const response = await transfer(app, orgId, owner.cookie, {
      memberId: admin.membershipId,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(204);
    const roles = await rolesOf(orgId);
    expect(roles.find((row) => row.id === admin.membershipId)?.role).toBe('owner');
    expect(roles.find((row) => row.id === ownerMembership)?.role).toBe('admin');
  });

  it('RN-02 the organization keeps exactly one owner after the transfer', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    await signUpMemberOf(app, orgId, 'agent');

    await transfer(app, orgId, owner.cookie, {
      memberId: admin.membershipId,
      password: TEST_PASSWORD,
    });

    const owners = (await rolesOf(orgId)).filter((row) => row.role === 'owner');
    expect(owners).toHaveLength(1);
  });

  it('RF-ORG-09 the former owner loses the owner permissions after the transfer', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');

    await transfer(app, orgId, owner.cookie, {
      memberId: admin.membershipId,
      password: TEST_PASSWORD,
    });

    const again = await transfer(app, orgId, owner.cookie, {
      memberId: admin.membershipId,
      password: TEST_PASSWORD,
    });
    expect(again.status).toBe(403);
    expect(again.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('RF-ORG-09 answers VALIDATION_FAILED when the target is an agent', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');

    const response = await transfer(app, orgId, owner.cookie, {
      memberId: agent.membershipId,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await rolesOf(orgId)).filter((row) => row.role === 'owner')).toHaveLength(1);
  });

  it('RF-ORG-09 answers VALIDATION_FAILED when the target is the owner itself', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const response = await transfer(app, orgId, owner.cookie, {
      memberId: await ownerMembershipId(owner.body.user.id, orgId),
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-ORG-09 answers INVALID_CREDENTIALS for a wrong password and changes nothing', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');

    const response = await transfer(app, orgId, owner.cookie, {
      memberId: admin.membershipId,
      password: 'wrong-password-123',
    });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await rolesOf(orgId)).find((row) => row.id === admin.membershipId)?.role).toBe('admin');
  });

  it('RN-04 refuses when the target already owns 3 organizations', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const extras = [buildOrganization(), buildOrganization()];
    await sharedDb().insert(organizations).values(extras);
    await sharedDb()
      .insert(memberships)
      .values(extras.map((org) => buildMembership(org.id, admin.body.user.id, 'owner')));

    const response = await transfer(app, orgId, owner.cookie, {
      memberId: admin.membershipId,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'LIMIT_ORGANIZATIONS' });
    expect((await rolesOf(orgId)).find((row) => row.id === admin.membershipId)?.role).toBe('admin');
  });

  it('SEG-02 admin and agent get FORBIDDEN', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const agent = await signUpMemberOf(app, orgId, 'agent');

    for (const actor of [admin, agent]) {
      const response = await transfer(app, orgId, actor.cookie, {
        memberId: admin.membershipId,
        password: TEST_PASSWORD,
      });
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('RN-01 a member id from another organization answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const other = await signUp(app);
    const foreignAdmin = await signUpMemberOf(app, other.body.organization.id, 'admin');

    const response = await transfer(app, owner.body.organization.id, owner.cookie, {
      memberId: foreignAdmin.membershipId,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RN-01 a non-member of the organization gets NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);

    const response = await transfer(app, owner.body.organization.id, outsider.cookie, {
      memberId: outsider.body.user.id,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(404);
  });

  it('RF-ORG-09 rejects a body without memberId or password', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await transfer(app, owner.body.organization.id, owner.cookie, {});

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-05 rejects a request without Origin', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await request(app)
      .post(`/api/orgs/${owner.body.organization.id}/transfer-ownership`)
      .set('Cookie', owner.cookie)
      .send({ memberId: owner.body.user.id, password: TEST_PASSWORD });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('RF-ORG-09 records org.ownership_transferred with the actor and the new owner', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');

    await transfer(app, orgId, owner.cookie, {
      memberId: admin.membershipId,
      password: TEST_PASSWORD,
    });

    const event = only(
      await sharedDb()
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, orgId),
            eq(auditEvents.type, 'org.ownership_transferred'),
          ),
        ),
    );
    expect(event).toMatchObject({
      actorUserId: owner.body.user.id,
      targetType: 'member',
      targetId: admin.membershipId,
      metadata: { fromUserId: owner.body.user.id, toUserId: admin.body.user.id },
    });
  });
});
