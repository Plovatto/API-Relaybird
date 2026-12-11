import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { permissionsFor } from '../../../src/config/permissions.js';
import { memberships, organizations, sessions } from '../../../src/database/schema/index.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';

const DAY_MS = 86_400_000;
const START = new Date('2026-03-01T00:00:00.000Z');

const getMe = (app: ReturnType<typeof buildTestApp>, cookie?: string) => {
  const call = request(app).get('/api/me');
  return cookie ? call.set('Cookie', cookie) : call;
};

describe('GET /api/me', () => {
  it('RF-AUTH-01 returns the profile and the memberships after sign-up with the session cookie', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);

    const response = await getMe(app, cookie);
    const [stored] = await sharedDb()
      .select()
      .from(memberships)
      .where(eq(memberships.userId, body.user.id));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      user: body.user,
      memberships: [
        {
          membershipId: stored?.id,
          displayName: body.user.name,
          organization: body.organization,
          role: 'owner',
          permissions: permissionsFor('owner'),
        },
      ],
    });
  });

  it('RF-HUM-03 returns the membership id and the display name chosen in the organization', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);
    await sharedDb()
      .update(memberships)
      .set({ displayName: 'Front Desk' })
      .where(eq(memberships.userId, body.user.id));

    const response = await getMe(app, cookie);
    const stored = await sharedDb()
      .select()
      .from(memberships)
      .where(eq(memberships.userId, body.user.id));

    expect(response.body).toMatchObject({
      memberships: [{ membershipId: stored[0]?.id, displayName: 'Front Desk' }],
    });
  });

  it.each(['admin', 'agent'] as const)(
    'SEG-02 returns permissions equal to permissionsFor(%s) for each membership',
    async (role) => {
      const app = buildTestApp();
      const owner = await signUp(app);
      const member = await signUp(app);
      await sharedDb()
        .insert(memberships)
        .values(buildMembership(owner.body.organization.id, member.body.user.id, role));

      const response = await getMe(app, member.cookie);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        memberships: [
          { organization: owner.body.organization, role, permissions: permissionsFor(role) },
          {
            organization: member.body.organization,
            role: 'owner',
            permissions: permissionsFor('owner'),
          },
        ],
      });
    },
  );

  it('RN-01 leaves deleted organizations out of the memberships', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: new Date() })
      .where(eq(organizations.id, body.organization.id));

    const response = await getMe(app, cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ memberships: [] });
  });

  it('SEG-04 answers 401 UNAUTHENTICATED without a cookie', async () => {
    const response = await getMe(buildTestApp());

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('SEG-04 answers 401 UNAUTHENTICATED with an unknown token', async () => {
    const response = await getMe(buildTestApp(), 'rb_session=unknown-token');

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('SEG-04 answers 401 UNAUTHENTICATED with a revoked session', async () => {
    const app = buildTestApp();
    const { cookie, token } = await signUp(app);
    await sharedDb()
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.tokenHash, hashToken(token)));

    const response = await getMe(app, cookie);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('RF-AUTH-04 answers 401 after 7 idle days and keeps a session used within 7 days', async () => {
    let now = START;
    const app = buildTestApp({ clock: () => now });
    const { cookie } = await signUp(app);

    now = new Date(START.getTime() + 6 * DAY_MS);
    expect((await getMe(app, cookie)).status).toBe(200);

    now = new Date(now.getTime() + 6 * DAY_MS);
    expect((await getMe(app, cookie)).status).toBe(200);

    now = new Date(now.getTime() + 7 * DAY_MS);
    const response = await getMe(app, cookie);
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('RF-AUTH-04 answers 401 after 30 days even when the session is in use', async () => {
    let now = START;
    const app = buildTestApp({ clock: () => now });
    const { cookie } = await signUp(app);
    for (let day = 5; day <= 30; day += 5) {
      now = new Date(START.getTime() + day * DAY_MS - 1000);
      expect((await getMe(app, cookie)).status).toBe(200);
    }

    now = new Date(START.getTime() + 30 * DAY_MS + 1000);
    const response = await getMe(app, cookie);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('SEG-03 never returns the password hash or the token hash', async () => {
    const app = buildTestApp();
    const { cookie, token } = await signUp(app);

    const response = await getMe(app, cookie);

    expect(JSON.stringify(response.body)).not.toMatch(/scrypt\$|password|tokenHash/i);
    expect(JSON.stringify(response.body)).not.toContain(hashToken(token));
  });

  it('answers RATE_LIMITED with Retry-After past the per-user limit', async () => {
    const app = buildTestApp({ userRateLimit: { windowMs: 60_000, limit: 2 } });
    const first = await signUp(app);
    const second = await signUp(app);

    expect((await getMe(app, first.cookie)).status).toBe(200);
    expect((await getMe(app, first.cookie)).status).toBe(200);
    const limited = await getMe(app, first.cookie);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await getMe(app, second.cookie)).status).toBe(200);
  });

  it('RF-AUTH-01 lists sign-up and /api/me in the OpenAPI document', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');

    const document = response.body as { paths: Record<string, unknown> };
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(['/api/auth/signup', '/api/me']),
    );
  });
});
