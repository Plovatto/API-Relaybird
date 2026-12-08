import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import {
  auditEvents,
  invites,
  memberships,
  organizations,
  type NewInvite,
  type Role,
} from '../../../src/database/schema/index.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface InviteShape {
  id: string;
  role: string;
  label: string | null;
  expiresAt: string;
}

interface CreatedInvite {
  invite: InviteShape;
  token: string;
  url: string;
}

const NOW = new Date('2026-06-01T10:00:00.000Z');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const createInvite = (app: TestApp, orgId: string, cookie: string, body: object) =>
  request(app)
    .post(`/api/orgs/${orgId}/invites`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie)
    .send(body);

const listInvites = (app: TestApp, orgId: string, cookie: string) =>
  request(app).get(`/api/orgs/${orgId}/invites`).set('Cookie', cookie);

const revokeInvite = (app: TestApp, orgId: string, id: string, cookie: string) =>
  request(app)
    .delete(`/api/orgs/${orgId}/invites/${id}`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie);

const asCreated = (response: request.Response): CreatedInvite => response.body as CreatedInvite;

const signUpMemberOf = async (app: TestApp, organizationId: string, role: Role) => {
  const member = await signUp(app);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organizationId, member.body.user.id, role));
  return member;
};

const makePro = (organizationId: string) =>
  sharedDb().update(organizations).set({ plan: 'pro' }).where(eq(organizations.id, organizationId));

const seedInvite = async (organizationId: string, overrides: Partial<NewInvite> = {}) => {
  const row: NewInvite = {
    id: uuidv7(),
    organizationId,
    tokenHash: hashToken(uuidv7()),
    role: 'agent',
    expiresAt: new Date(Date.now() + WEEK_MS),
    ...overrides,
  };
  await sharedDb().insert(invites).values(row);
  return row;
};

const auditTypes = async (organizationId: string, type: 'invite.created' | 'invite.revoked') =>
  sharedDb()
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.type, type)));

describe('POST /api/orgs/:orgId/invites', () => {
  it('RF-ORG-04 creates a 7-day invite link and returns the token only once', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const response = await createInvite(app, orgId, owner.cookie, {
      role: 'agent',
      label: 'Support hire',
    });

    expect(response.status).toBe(201);
    const created = asCreated(response);
    expect(created.url).toBe(`${webOrigin}/invite/${created.token}`);
    expect(created.invite).toMatchObject({ role: 'agent', label: 'Support hire' });
    expect(created.invite.expiresAt).toBe(new Date(NOW.getTime() + WEEK_MS).toISOString());
    expect(created.token.length).toBeGreaterThanOrEqual(43);

    const listed = await listInvites(app, orgId, owner.cookie);
    expect(JSON.stringify(listed.body)).not.toContain(created.token);
  });

  it('RF-ORG-04 stores only the hash of the token', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const created = asCreated(
      await createInvite(app, owner.body.organization.id, owner.cookie, { role: 'agent' }),
    );

    const row = only(
      await sharedDb().select().from(invites).where(eq(invites.id, created.invite.id)),
    );
    expect(row.tokenHash).toBe(hashToken(created.token));
    expect(row.tokenHash).not.toBe(created.token);
    expect(row.createdBy).toBe(owner.body.user.id);
  });

  it('RN-03 admin can invite admins and agents', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await makePro(orgId);
    const admin = await signUpMemberOf(app, orgId, 'admin');

    const asAdmin = await createInvite(app, orgId, admin.cookie, { role: 'admin' });
    const asAgent = await createInvite(app, orgId, admin.cookie, { role: 'agent' });

    expect(asAdmin.status).toBe(201);
    expect(asAgent.status).toBe(201);
  });

  it('RN-03 role owner is VALIDATION_FAILED', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await createInvite(app, owner.body.organization.id, owner.cookie, {
      role: 'owner',
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-ORG-04 rejects a label longer than 60 characters', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await createInvite(app, owner.body.organization.id, owner.cookie, {
      role: 'agent',
      label: 'x'.repeat(61),
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RN-05 refuses the 21st pending invite with LIMIT_INVITES', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await makePro(orgId);
    for (let index = 0; index < 20; index += 1) {
      await seedInvite(orgId);
    }

    const response = await createInvite(app, orgId, owner.cookie, { role: 'agent' });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'LIMIT_INVITES' });
  });

  it('RN-06 members plus pending invites cannot pass the Free limit', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const first = await createInvite(app, orgId, owner.cookie, { role: 'agent' });
    const second = await createInvite(app, orgId, owner.cookie, { role: 'agent' });

    expect(first.status).toBe(201);
    expect(second.status).toBe(422);
    expect(second.body).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { limit: 2, used: 2 },
    });
  });

  it('RN-06 revoked and expired invites do not count', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await seedInvite(orgId, { revokedAt: new Date() });
    await seedInvite(orgId, { expiresAt: new Date(Date.now() - 1000) });

    const response = await createInvite(app, orgId, owner.cookie, { role: 'agent' });

    expect(response.status).toBe(201);
  });

  it('SEG-02 an agent gets FORBIDDEN on list, create and revoke', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const agent = await signUpMemberOf(app, orgId, 'agent');
    const seeded = await seedInvite(orgId);

    const listed = await listInvites(app, orgId, agent.cookie);
    const created = await createInvite(app, orgId, agent.cookie, { role: 'agent' });
    const revoked = await revokeInvite(app, orgId, seeded.id, agent.cookie);

    expect([listed.status, created.status, revoked.status]).toEqual([403, 403, 403]);
  });

  it('RF-ORG-11 writes an invite.created audit event', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;

    const created = asCreated(await createInvite(app, orgId, owner.cookie, { role: 'admin' }));

    const event = only(await auditTypes(orgId, 'invite.created'));
    expect(event).toMatchObject({
      actorUserId: owner.body.user.id,
      targetType: 'invite',
      targetId: created.invite.id,
    });
    expect(JSON.stringify(event.metadata)).not.toContain(created.token);
  });

  it('SEG-05 creating without Origin is rejected', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await request(app)
      .post(`/api/orgs/${owner.body.organization.id}/invites`)
      .set('Cookie', owner.cookie)
      .send({ role: 'agent' });

    expect(response.status).toBe(403);
  });
});

describe('GET /api/orgs/:orgId/invites', () => {
  it('RF-ORG-04 lists only pending invites', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await makePro(orgId);
    const pending = await seedInvite(orgId, { label: 'Pending' });
    await seedInvite(orgId, { revokedAt: new Date() });
    await seedInvite(orgId, { acceptedAt: new Date() });
    await seedInvite(orgId, { expiresAt: new Date(Date.now() - 1000) });

    const response = await listInvites(app, orgId, owner.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ items: [{ id: pending.id, label: 'Pending' }] });
    expect((response.body as { items: unknown[] }).items).toHaveLength(1);
  });

  it('RN-01 never lists invites of another organization', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const other = await signUp(app);
    await seedInvite(other.body.organization.id);

    const response = await listInvites(app, owner.body.organization.id, owner.cookie);

    expect((response.body as { items: unknown[] }).items).toHaveLength(0);
  });
});

describe('DELETE /api/orgs/:orgId/invites/:id', () => {
  it('RF-ORG-06 revokes a pending invite', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const created = asCreated(await createInvite(app, orgId, owner.cookie, { role: 'agent' }));

    const response = await revokeInvite(app, orgId, created.invite.id, owner.cookie);

    expect(response.status).toBe(204);
    const row = only(
      await sharedDb().select().from(invites).where(eq(invites.id, created.invite.id)),
    );
    expect(row.revokedAt).not.toBeNull();
    const listed = await listInvites(app, orgId, owner.cookie);
    expect((listed.body as { items: unknown[] }).items).toHaveLength(0);
    expect(await auditTypes(orgId, 'invite.revoked')).toHaveLength(1);
  });

  it('RF-ORG-06 revoking an accepted, revoked or expired invite is NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    await makePro(orgId);
    const accepted = await seedInvite(orgId, { acceptedAt: new Date() });
    const revoked = await seedInvite(orgId, { revokedAt: new Date() });
    const expired = await seedInvite(orgId, { expiresAt: new Date(Date.now() - 1000) });

    const statuses = [];
    for (const invite of [accepted, revoked, expired]) {
      statuses.push((await revokeInvite(app, orgId, invite.id, owner.cookie)).status);
    }

    expect(statuses).toEqual([404, 404, 404]);
  });

  it('RN-01 an invite id from another organization answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);
    const other = await signUp(app);
    const foreign = await seedInvite(other.body.organization.id);

    const response = await revokeInvite(app, owner.body.organization.id, foreign.id, owner.cookie);

    expect(response.status).toBe(404);
    const row = only(await sharedDb().select().from(invites).where(eq(invites.id, foreign.id)));
    expect(row.revokedAt).toBeNull();
  });

  it('RF-ORG-06 a malformed invite id answers NOT_FOUND', async () => {
    const app = buildTestApp();
    const owner = await signUp(app);

    const response = await revokeInvite(app, owner.body.organization.id, 'nope', owner.cookie);

    expect(response.status).toBe(404);
  });
});
