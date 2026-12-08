import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { memberships, organizations, type Role } from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

const getOrganization = (app: TestApp, orgId: string, cookie?: string) => {
  const call = request(app).get(`/api/orgs/${orgId}`);
  return cookie ? call.set('Cookie', cookie) : call;
};

const signUpMemberOf = async (app: TestApp, organizationId: string, role: Role) => {
  const member = await signUp(app);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organizationId, member.body.user.id, role));
  return member;
};

describe('GET /api/orgs/:orgId', () => {
  it('RF-ORG-02 the owner gets the organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await getOrganization(app, owner.body.organization.id, owner.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual(owner.body.organization);
  });

  it('RF-ORG-02 an admin gets the organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await signUpMemberOf(app, owner.body.organization.id, 'admin');

    const response = await getOrganization(app, owner.body.organization.id, admin.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual(owner.body.organization);
  });

  it('SEG-02 an agent gets FORBIDDEN', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const agent = await signUpMemberOf(app, owner.body.organization.id, 'agent');

    const response = await getOrganization(app, owner.body.organization.id, agent.cookie);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('SEG-02 the FORBIDDEN message follows Accept-Language', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const agent = await signUpMemberOf(app, owner.body.organization.id, 'agent');

    const response = await getOrganization(app, owner.body.organization.id, agent.cookie).set(
      'Accept-Language',
      'pt-BR',
    );

    expect(response.body).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Você não tem permissão para fazer isso.',
    });
  });

  it('RN-01 a non-member gets NOT_FOUND for another organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);

    const response = await getOrganization(app, owner.body.organization.id, outsider.cookie);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SEG-01 a non-member cannot tell an existing organization from one that does not exist', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);

    const existing = await getOrganization(app, owner.body.organization.id, outsider.cookie);
    const missing = await getOrganization(app, uuidv7(), outsider.cookie);

    expect(existing.status).toBe(missing.status);
    expect(existing.body).toEqual(missing.body);
  });

  it.each(['not-a-uuid', '123', 'x'.repeat(200)])(
    'RN-01 a malformed organization id (%s) answers NOT_FOUND',
    async (orgId) => {
      const app = buildTestApp();
      const owner = await signUp(app);

      const response = await getOrganization(app, orgId, owner.cookie);

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    },
  );

  it('RN-01 an unknown organization id answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await getOrganization(app, uuidv7(), owner.cookie);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RN-01 a deleted organization answers NOT_FOUND to its own members', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await signUpMemberOf(app, owner.body.organization.id, 'admin');
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: new Date() })
      .where(eq(organizations.id, owner.body.organization.id));

    for (const { cookie } of [owner, admin]) {
      const response = await getOrganization(app, owner.body.organization.id, cookie);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('RN-01 a removed member answers NOT_FOUND right away', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const admin = await signUpMemberOf(app, owner.body.organization.id, 'admin');
    expect((await getOrganization(app, owner.body.organization.id, admin.cookie)).status).toBe(200);
    await sharedDb()
      .delete(memberships)
      .where(
        and(
          eq(memberships.userId, admin.body.user.id),
          eq(memberships.organizationId, owner.body.organization.id),
        ),
      );

    const response = await getOrganization(app, owner.body.organization.id, admin.cookie);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SEG-04 answers UNAUTHENTICATED without a session, before looking at the organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const known = await getOrganization(app, owner.body.organization.id);
    const unknown = await getOrganization(app, uuidv7());

    for (const response of [known, unknown]) {
      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    }
  });

  it('SEG-01 each user only sees the organization they belong to', async () => {
    const app = buildTestApp();
    const first = await signUp(app);
    const second = await signUp(app);

    const own = await getOrganization(app, first.body.organization.id, first.cookie);
    const foreign = await getOrganization(app, second.body.organization.id, first.cookie);

    expect(own.status).toBe(200);
    expect(foreign.status).toBe(404);
    expect(JSON.stringify(foreign.body)).not.toContain(second.body.organization.name);
  });
});
