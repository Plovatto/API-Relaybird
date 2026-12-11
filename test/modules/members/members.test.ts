import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import {
  auditEvents,
  memberships,
  type AuditEventType,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

type TestApp = ReturnType<typeof buildTestApp>;
type Actor = Awaited<ReturnType<typeof signUp>>;

interface MemberItem {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
}

const signUpMemberOf = async (app: TestApp, organizationId: string, role: Role) => {
  const member = await signUp(app);
  const membership = buildMembership(organizationId, member.body.user.id, role);
  await sharedDb().insert(memberships).values(membership);
  return { ...member, membershipId: membership.id };
};

const ownerMembershipId = async (owner: Actor): Promise<string> =>
  only(
    await sharedDb().select().from(memberships).where(eq(memberships.userId, owner.body.user.id)),
  ).id;

const membersUrl = (orgId: string, suffix = '') => `/api/orgs/${orgId}/members${suffix}`;

const listMembers = (app: TestApp, orgId: string, cookie: string) =>
  request(app).get(membersUrl(orgId)).set('Cookie', cookie);

const changeRole = (app: TestApp, orgId: string, memberId: string, cookie: string, body: object) =>
  request(app)
    .patch(membersUrl(orgId, `/${memberId}`))
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send(body);

const removeMember = (app: TestApp, orgId: string, memberId: string, cookie: string) =>
  request(app)
    .delete(membersUrl(orgId, `/${memberId}`))
    .set('Origin', webOrigin)
    .set('Cookie', cookie);

const leave = (app: TestApp, orgId: string, cookie: string) =>
  request(app).post(membersUrl(orgId, '/me/leave')).set('Origin', webOrigin).set('Cookie', cookie);

const eventsOf = (organizationId: string, type: AuditEventType) =>
  sharedDb()
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.type, type)));

const roleOf = async (membershipId: string): Promise<Role | undefined> =>
  (await sharedDb().select().from(memberships).where(eq(memberships.id, membershipId)))[0]?.role;

describe('GET /api/orgs/:orgId/members', () => {
  it('RF-ORG-07 lists the members with user data and role', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');

    const response = await listMembers(app, orgId, owner.cookie);

    expect(response.status).toBe(200);
    const { items } = response.body as { items: MemberItem[] };
    expect(items.map((item) => item.role)).toEqual(['owner', 'agent']);
    expect(items[1]).toMatchObject({
      id: agent.membershipId,
      userId: agent.body.user.id,
      name: agent.body.user.name,
      email: agent.body.user.email,
    });
    expect(new Date(only(items).joinedAt).toISOString()).toBe(only(items).joinedAt);
  });

  it('RF-ORG-07 an admin lists the members', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await signUpMemberOf(app, owner.body.organization.id, 'admin');

    const response = await listMembers(app, owner.body.organization.id, admin.cookie);

    expect(response.status).toBe(200);
  });

  it('SEG-02 an agent gets FORBIDDEN on the list, PATCH and DELETE', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');
    const other = await signUpMemberOf(app, orgId, 'agent');

    const responses = [
      await listMembers(app, orgId, agent.cookie),
      await changeRole(app, orgId, other.membershipId, agent.cookie, { role: 'admin' }),
      await removeMember(app, orgId, other.membershipId, agent.cookie),
    ];

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('RN-01 a user outside the organization gets NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);

    const response = await listMembers(app, owner.body.organization.id, outsider.cookie);

    expect(response.status).toBe(404);
  });
});

describe('PATCH /api/orgs/:orgId/members/:memberId', () => {
  it('RF-ORG-07 the owner changes an admin to agent and back', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');

    const demoted = await changeRole(app, orgId, admin.membershipId, owner.cookie, {
      role: 'agent',
    });
    const promoted = await changeRole(app, orgId, admin.membershipId, owner.cookie, {
      role: 'admin',
    });

    expect(demoted.status).toBe(200);
    expect(demoted.body).toMatchObject({ id: admin.membershipId, role: 'agent' });
    expect(promoted.status).toBe(200);
    expect(promoted.body).toMatchObject({ id: admin.membershipId, role: 'admin' });
    expect(await roleOf(admin.membershipId)).toBe('admin');
  });

  it('RN-03 an admin changes an agent to admin', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const agent = await signUpMemberOf(app, orgId, 'agent');

    const response = await changeRole(app, orgId, agent.membershipId, admin.cookie, {
      role: 'admin',
    });

    expect(response.status).toBe(200);
    expect(await roleOf(agent.membershipId)).toBe('admin');
  });

  it('RN-03 an admin cannot change another admin', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const otherAdmin = await signUpMemberOf(app, orgId, 'admin');

    const response = await changeRole(app, orgId, otherAdmin.membershipId, admin.cookie, {
      role: 'agent',
    });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(await roleOf(otherAdmin.membershipId)).toBe('admin');
  });

  it('RN-02 nobody can demote the owner', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const ownerId = await ownerMembershipId(owner);

    const byAdmin = await changeRole(app, orgId, ownerId, admin.cookie, { role: 'agent' });
    const bySelf = await changeRole(app, orgId, ownerId, owner.cookie, { role: 'admin' });

    for (const response of [byAdmin, bySelf]) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'OWNER_REQUIRED' });
    }
    expect(await roleOf(ownerId)).toBe('owner');
  });

  it('RN-03 an admin cannot change the own role', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await signUpMemberOf(app, owner.body.organization.id, 'admin');

    const response = await changeRole(
      app,
      owner.body.organization.id,
      admin.membershipId,
      admin.cookie,
      { role: 'agent' },
    );

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('RN-02 the role owner in the body is VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');

    const response = await changeRole(app, orgId, admin.membershipId, owner.cookie, {
      role: 'owner',
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await roleOf(admin.membershipId)).toBe('admin');
  });

  it('RF-ORG-07 records member.role_changed with the old and new role', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');

    await changeRole(app, orgId, agent.membershipId, owner.cookie, { role: 'admin' });

    const event = only(await eventsOf(orgId, 'member.role_changed'));
    expect(event).toMatchObject({
      actorUserId: owner.body.user.id,
      targetType: 'member',
      targetId: agent.membershipId,
      metadata: { userId: agent.body.user.id, from: 'agent', to: 'admin' },
    });
  });

  it('RF-ORG-07 setting the same role changes nothing and records nothing', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');

    const response = await changeRole(app, orgId, agent.membershipId, owner.cookie, {
      role: 'agent',
    });

    expect(response.status).toBe(200);
    expect(await eventsOf(orgId, 'member.role_changed')).toHaveLength(0);
  });

  it('RN-01 a member id from another organization answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const otherOwner = await signUp(app);
    const foreign = await signUpMemberOf(app, otherOwner.body.organization.id, 'agent');

    const response = await changeRole(
      app,
      owner.body.organization.id,
      foreign.membershipId,
      owner.cookie,
      { role: 'admin' },
    );

    expect(response.status).toBe(404);
    expect(await roleOf(foreign.membershipId)).toBe('agent');
  });

  it('RN-01 a malformed or unknown member id answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const malformed = await changeRole(app, orgId, 'not-a-uuid', owner.cookie, { role: 'admin' });
    const unknown = await changeRole(app, orgId, uuidv7(), owner.cookie, { role: 'admin' });

    expect(malformed.status).toBe(404);
    expect(unknown.status).toBe(404);
  });
});

describe('DELETE /api/orgs/:orgId/members/:memberId', () => {
  it('RF-ORG-07 the owner removes an admin, who then gets NOT_FOUND on the organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');

    const response = await removeMember(app, orgId, admin.membershipId, owner.cookie);

    expect(response.status).toBe(204);
    expect(await roleOf(admin.membershipId)).toBeUndefined();
    const after = await listMembers(app, orgId, admin.cookie);
    expect(after.status).toBe(404);
  });

  it('RN-03 an admin removes an agent and records member.removed', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const agent = await signUpMemberOf(app, orgId, 'agent');

    const response = await removeMember(app, orgId, agent.membershipId, admin.cookie);

    expect(response.status).toBe(204);
    const event = only(await eventsOf(orgId, 'member.removed'));
    expect(event).toMatchObject({
      actorUserId: admin.body.user.id,
      targetId: agent.membershipId,
      metadata: { userId: agent.body.user.id, role: 'agent' },
    });
  });

  it('RN-03 an admin cannot remove another admin', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const otherAdmin = await signUpMemberOf(app, orgId, 'admin');

    const response = await removeMember(app, orgId, otherAdmin.membershipId, admin.cookie);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(await roleOf(otherAdmin.membershipId)).toBe('admin');
  });

  it('RN-02 nobody can remove the owner', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const admin = await signUpMemberOf(app, orgId, 'admin');
    const ownerId = await ownerMembershipId(owner);

    const byAdmin = await removeMember(app, orgId, ownerId, admin.cookie);
    const bySelf = await removeMember(app, orgId, ownerId, owner.cookie);

    for (const response of [byAdmin, bySelf]) {
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'OWNER_REQUIRED' });
    }
    expect(await roleOf(ownerId)).toBe('owner');
  });

  it('RN-01 a member id from another organization answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const otherOwner = await signUp(app);
    const foreign = await signUpMemberOf(app, otherOwner.body.organization.id, 'agent');

    const response = await removeMember(
      app,
      owner.body.organization.id,
      foreign.membershipId,
      owner.cookie,
    );

    expect(response.status).toBe(404);
    expect(await roleOf(foreign.membershipId)).toBe('agent');
  });
});

describe('POST /api/orgs/:orgId/members/me/leave', () => {
  it.each(['admin', 'agent'] as const)(
    'RF-ORG-08 an %s can leave and records member.left',
    async (role) => {
      const app = buildTestApp();
      const owner = await signUp(app);
      const orgId = owner.body.organization.id;
      const member = await signUpMemberOf(app, orgId, role);

      const response = await leave(app, orgId, member.cookie);

      expect(response.status).toBe(204);
      expect(await roleOf(member.membershipId)).toBeUndefined();
      const event = only(await eventsOf(orgId, 'member.left'));
      expect(event).toMatchObject({
        actorUserId: member.body.user.id,
        targetId: member.membershipId,
        metadata: { role },
      });
      expect((await listMembers(app, orgId, member.cookie)).status).toBe(404);
    },
  );

  it('RN-02 the owner cannot leave', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await leave(app, owner.body.organization.id, owner.cookie);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'OWNER_REQUIRED' });
    expect(await roleOf(await ownerMembershipId(owner))).toBe('owner');
  });

  it('RN-01 a user outside the organization gets NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);

    const response = await leave(app, owner.body.organization.id, outsider.cookie);

    expect(response.status).toBe(404);
  });

  it('SEG-05 leaving without a session answers UNAUTHENTICATED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await request(app)
      .post(membersUrl(owner.body.organization.id, '/me/leave'))
      .set('Origin', webOrigin);

    expect(response.status).toBe(401);
  });
});

const renameSelf = (app: TestApp, orgId: string, cookie: string, body: object) =>
  request(app)
    .patch(membersUrl(orgId, '/me'))
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send(body);

const storedDisplayName = async (membershipId: string) =>
  only(await sharedDb().select().from(memberships).where(eq(memberships.id, membershipId)))
    .displayName;

describe('PATCH /api/orgs/:orgId/members/me', () => {
  it('RF-HUM-03 every role sets its own display name', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');

    const response = await renameSelf(app, orgId, agent.cookie, { displayName: '  Ana Souza  ' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ membershipId: agent.membershipId, displayName: 'Ana Souza' });
    expect(await storedDisplayName(agent.membershipId)).toBe('Ana Souza');
  });

  it('RF-HUM-03 a name of 40 characters is accepted and 41 or an empty name is refused', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const accepted = await renameSelf(app, orgId, owner.cookie, { displayName: 'a'.repeat(40) });
    const tooLong = await renameSelf(app, orgId, owner.cookie, { displayName: 'a'.repeat(41) });
    const blank = await renameSelf(app, orgId, owner.cookie, { displayName: '   ' });
    const missing = await renameSelf(app, orgId, owner.cookie, {});

    expect(accepted.status).toBe(200);
    expect([tooLong.status, blank.status, missing.status]).toEqual([400, 400, 400]);
    expect(tooLong.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-HUM-03 null goes back to the account name', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await renameSelf(app, orgId, owner.cookie, { displayName: 'Desk' });

    const response = await renameSelf(app, orgId, owner.cookie, { displayName: null });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ displayName: owner.body.user.name });
    expect(await storedDisplayName(await ownerMembershipId(owner))).toBeNull();
  });

  it('RF-HUM-03 the name is per organization and touches no other member', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');

    await renameSelf(app, orgId, agent.cookie, { displayName: 'Only here' });

    expect(await storedDisplayName(await ownerMembershipId(owner))).toBeNull();
    expect(await storedDisplayName(agent.membershipId)).toBe('Only here');
  });

  it('SEG-05 renaming without a session answers UNAUTHENTICATED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await request(app)
      .patch(membersUrl(owner.body.organization.id, '/me'))
      .set('Origin', webOrigin)
      .send({ displayName: 'x' });

    expect(response.status).toBe(401);
  });

  it('RN-01 renaming in an organization the user does not belong to answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);

    const response = await renameSelf(app, owner.body.organization.id, outsider.cookie, {
      displayName: 'x',
    });

    expect(response.status).toBe(404);
  });
});
