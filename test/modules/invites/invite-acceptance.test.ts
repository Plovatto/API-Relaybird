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
} from '../../../src/database/schema/index.js';
import { generateSessionToken, hashToken } from '../../../src/lib/tokens.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const seedInvite = async (organizationId: string, overrides: Partial<NewInvite> = {}) => {
  const token = generateSessionToken();
  const row: NewInvite = {
    id: uuidv7(),
    organizationId,
    tokenHash: hashToken(token),
    role: 'agent',
    expiresAt: new Date(NOW.getTime() + WEEK_MS),
    ...overrides,
  };
  await sharedDb().insert(invites).values(row);
  return { token, row };
};

const preview = (app: ReturnType<typeof buildTestApp>, token: string) =>
  request(app).get(`/api/invites/${token}`);

const accept = (app: ReturnType<typeof buildTestApp>, token: string, cookie?: string) => {
  const call = request(app).post(`/api/invites/${token}/accept`).set('Origin', webOrigin);
  return cookie === undefined ? call : call.set('Cookie', cookie);
};

const joinOtherOrganizations = async (userId: string, total: number) => {
  for (let index = 0; index < total; index += 1) {
    const organization = buildOrganization();
    await sharedDb().insert(organizations).values(organization);
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(organization.id, userId, 'agent'));
  }
};

describe('GET /api/invites/:token', () => {
  it('RF-ORG-05 shows the organization and role of a valid invite', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token, row } = await seedInvite(owner.body.organization.id, {
      role: 'admin',
      label: 'Support hire',
    });

    const response = await preview(app, token);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      organizationName: owner.body.organization.name,
      role: 'admin',
      label: 'Support hire',
      expiresAt: row.expiresAt.toISOString(),
    });
  });

  it('RN-05 expired, revoked, used and unknown tokens answer the same INVITE_INVALID', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const expired = await seedInvite(orgId, { expiresAt: new Date(NOW.getTime() - 1) });
    const revoked = await seedInvite(orgId, { revokedAt: NOW });
    const used = await seedInvite(orgId, { acceptedAt: NOW });

    const answers = await Promise.all(
      [expired.token, revoked.token, used.token, generateSessionToken()].map(async (token) => {
        const response = await preview(app, token);
        return { status: response.status, body: response.body as unknown };
      }),
    );

    for (const answer of answers) {
      expect(answer.status).toBe(410);
      expect(answer.body).toMatchObject({ code: 'INVITE_INVALID' });
      expect(answer).toEqual(answers[0]);
    }
  });

  it('INVITE_INVALID for an invite of a deleted organization', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token } = await seedInvite(owner.body.organization.id);
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: NOW })
      .where(eq(organizations.id, owner.body.organization.id));

    const response = await preview(app, token);

    expect(response.status).toBe(410);
    expect(response.body).toMatchObject({ code: 'INVITE_INVALID' });
  });

  it('SEG-16 rate limits the public preview per IP', async () => {
    const app = buildTestApp({ invitePreviewRateLimit: { windowMs: 60_000, limit: 2 } });

    await preview(app, 'unknown');
    await preview(app, 'unknown');
    const response = await preview(app, 'unknown');

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('POST /api/invites/:token/accept', () => {
  it('RF-ORG-05 accepting creates the membership with the invited role', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const { token, row } = await seedInvite(orgId, { role: 'admin' });
    const invitee = await signUp(app);

    const response = await accept(app, token, invitee.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      organization: { id: orgId },
      role: 'admin',
      permissions: expect.arrayContaining(['members:write']) as unknown,
    });
    const me = await request(app).get('/api/me').set('Cookie', invitee.cookie);
    expect(me.body).toMatchObject({
      memberships: expect.arrayContaining([
        expect.objectContaining({
          role: 'admin',
          organization: expect.objectContaining({ id: orgId }) as unknown,
        }),
      ]) as unknown,
    });
    const stored = only(await sharedDb().select().from(invites).where(eq(invites.id, row.id)));
    expect(stored.acceptedAt).toEqual(NOW);
    expect(stored.acceptedBy).toBe(invitee.body.user.id);
  });

  it('RF-ORG-05 writes the invite.accepted audit event', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const { token, row } = await seedInvite(orgId);
    const invitee = await signUp(app);

    await accept(app, token, invitee.cookie);

    const events = await sharedDb()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, orgId), eq(auditEvents.type, 'invite.accepted')));
    expect(only(events)).toMatchObject({
      actorUserId: invitee.body.user.id,
      targetType: 'invite',
      targetId: row.id,
    });
  });

  it('RN-05 a token works only once', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token } = await seedInvite(owner.body.organization.id);
    const first = await signUp(app);
    const second = await signUp(app);

    const responses = await Promise.all([
      accept(app, token, first.cookie),
      accept(app, token, second.cookie),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 410]);
    const loser = responses.find((response) => response.status === 410);
    expect(loser?.body).toMatchObject({ code: 'INVITE_INVALID' });
    const joined = await sharedDb()
      .select()
      .from(memberships)
      .where(eq(memberships.organizationId, owner.body.organization.id));
    expect(joined).toHaveLength(2);
  });

  it('RN-05 expired, revoked and used tokens answer INVITE_INVALID on accept', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const orgId = owner.body.organization.id;
    const invitee = await signUp(app);
    const tokens = [
      (await seedInvite(orgId, { expiresAt: new Date(NOW.getTime() - 1) })).token,
      (await seedInvite(orgId, { revokedAt: NOW })).token,
      (await seedInvite(orgId, { acceptedAt: NOW })).token,
      generateSessionToken(),
    ];

    for (const token of tokens) {
      const response = await accept(app, token, invitee.cookie);
      expect(response.status).toBe(410);
      expect(response.body).toMatchObject({ code: 'INVITE_INVALID' });
    }
  });

  it('INVITE_INVALID for an invite of a deleted organization', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token } = await seedInvite(owner.body.organization.id);
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: NOW })
      .where(eq(organizations.id, owner.body.organization.id));
    const invitee = await signUp(app);

    const response = await accept(app, token, invitee.cookie);

    expect(response.status).toBe(410);
    expect(response.body).toMatchObject({ code: 'INVITE_INVALID' });
  });

  it('RF-ORG-05 answers ALREADY_MEMBER for a member and the invite stays pending', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token, row } = await seedInvite(owner.body.organization.id);

    const response = await accept(app, token, owner.cookie);

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'ALREADY_MEMBER' });
    const stored = only(await sharedDb().select().from(invites).where(eq(invites.id, row.id)));
    expect(stored.acceptedAt).toBeNull();
  });

  it('RN-04 refuses when the user is already in 10 organizations', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token, row } = await seedInvite(owner.body.organization.id);
    const invitee = await signUp(app);
    await joinOtherOrganizations(invitee.body.user.id, 9);

    const response = await accept(app, token, invitee.cookie);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: 'LIMIT_ORGANIZATIONS' });
    const stored = only(await sharedDb().select().from(invites).where(eq(invites.id, row.id)));
    expect(stored.acceptedAt).toBeNull();
  });

  it('RN-04 does not count deleted organizations', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token } = await seedInvite(owner.body.organization.id);
    const invitee = await signUp(app);
    await joinOtherOrganizations(invitee.body.user.id, 9);
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: NOW })
      .where(eq(organizations.id, invitee.body.organization.id));

    const response = await accept(app, token, invitee.cookie);

    expect(response.status).toBe(200);
  });

  it('accept without a session answers 401', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token } = await seedInvite(owner.body.organization.id);

    const response = await accept(app, token);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('SEG-05 accept without Origin is rejected', async () => {
    const app = buildTestApp({ clock: () => NOW });
    const owner = await signUp(app);
    const { token } = await seedInvite(owner.body.organization.id);
    const invitee = await signUp(app);

    const response = await request(app)
      .post(`/api/invites/${token}/accept`)
      .set('Cookie', invitee.cookie);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });
});
