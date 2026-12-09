import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import {
  memberships,
  organizations,
  recoveryCodes,
  sessions,
  users,
} from '../../../src/database/schema/index.js';
import { createRecoveryCodeHasher, hashToken } from '../../../src/lib/tokens.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { validEnvSource } from '../../fixtures/env.js';
import {
  cookieToken,
  parseSignup,
  postSignup,
  sessionCookie,
  validSignupBody,
} from '../../helpers/auth.js';
import { only } from '../../helpers/rows.js';

const signup = (body: object, headers: Record<string, string> = {}, app = buildTestApp()) =>
  postSignup(app, body, headers);

const sessionOf = async (userId: string) =>
  only(await sharedDb().select().from(sessions).where(eq(sessions.userId, userId)));

describe('POST /api/auth/signup', () => {
  it('RF-AUTH-01 sign-up creates the account, an owned organization and a session', async () => {
    const body = validSignupBody({ organizationName: `Acme Support ${uuidv7()}` });

    const response = await signup(body, { 'User-Agent': 'Agent/1.0' });

    expect(response.status).toBe(201);
    const { user, organization } = parseSignup(response);
    expect(user).toMatchObject({
      email: body.email,
      name: 'Ana Souza',
      locale: 'en',
      theme: 'system',
    });
    expect(organization).toMatchObject({
      name: body.organizationName,
      timezone: 'America/Sao_Paulo',
      defaultLocale: 'en',
      plan: 'free',
    });
    expect(organization.slug).toMatch(/^acme-support-/);
    const membership = only(
      await sharedDb().select().from(memberships).where(eq(memberships.userId, user.id)),
    );
    expect(membership).toMatchObject({ organizationId: organization.id, role: 'owner' });
    expect((await sessionOf(user.id)).userAgent).toBe('Agent/1.0');
  });

  it('RF-AUTH-01 names the organization after the user when no name is given', async () => {
    const response = await signup(
      validSignupBody({ organizationName: undefined, name: 'Ana Souza' }),
    );

    expect(response.status).toBe(201);
    expect(parseSignup(response).organization.name).toBe('Ana Souza');
  });

  it('RF-AUTH-01 takes the locale from Accept-Language for the user and the organization', async () => {
    const response = await signup(validSignupBody(), { 'Accept-Language': 'pt-BR,pt;q=0.9' });

    const { user, organization } = parseSignup(response);
    expect(user.locale).toBe('pt');
    expect(organization.defaultLocale).toBe('pt');
  });

  it('RF-AUTH-01 gives a second organization with the same name a different slug', async () => {
    const organizationName = `Twin ${uuidv7()}`;

    const first = await signup(validSignupBody({ organizationName }));
    const second = await signup(validSignupBody({ organizationName }));

    expect(second.status).toBe(201);
    const secondSlug = parseSignup(second).organization.slug;
    expect(secondSlug).not.toBe(parseSignup(first).organization.slug);
    expect(secondSlug).toMatch(/^twin-.+-[a-z0-9]{6}$/);
  });

  it('RF-AUTH-01 normalizes the email', async () => {
    const local = `ana-${uuidv7()}`;

    const response = await signup(validSignupBody({ email: `  ${local}@X.COM ` }));

    expect(response.status).toBe(201);
    expect(parseSignup(response).user.email).toBe(`${local}@x.com`);
  });

  it('RF-AUTH-01 answers EMAIL_TAKEN for a duplicate regardless of case and creates nothing', async () => {
    const email = `dup-${uuidv7()}@example.com`;
    await signup(validSignupBody({ email }));
    const organizationName = `Rejected ${uuidv7()}`;

    const response = await signup(
      validSignupBody({ email: email.toUpperCase(), organizationName }),
    );

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'EMAIL_TAKEN' });
    const rejected = await sharedDb()
      .select()
      .from(organizations)
      .where(eq(organizations.name, organizationName));
    expect(rejected).toHaveLength(0);
  });

  it.each([
    ['name with 1 character', { name: 'A' }, 'name'],
    ['name with 81 characters', { name: 'a'.repeat(81) }, 'name'],
    ['password with 9 characters', { password: 'a'.repeat(9) }, 'password'],
    ['password with 129 characters', { password: 'a'.repeat(129) }, 'password'],
    ['invalid email', { email: 'not-an-email' }, 'email'],
    ['organization name with 1 character', { organizationName: 'A' }, 'organizationName'],
    [
      'organization name with 61 characters',
      { organizationName: 'a'.repeat(61) },
      'organizationName',
    ],
  ])(
    'RF-AUTH-01 rejects %s with VALIDATION_FAILED and field details',
    async (_label, patch, field) => {
      const response = await signup(validSignupBody(patch));

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: { [field]: expect.any(Array) as unknown } },
      });
    },
  );

  it('SEG-03 rejects a password from the common list regardless of case', async () => {
    const response = await signup(validSignupBody({ password: 'QWERTYUIOP' }));

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'PASSWORD_TOO_COMMON' });
  });

  it('RF-AUTH-02 returns 8 recovery codes once and stores only their hashes', async () => {
    const response = await signup(validSignupBody());

    const { user, recoveryCodes: codes } = parseSignup(response);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) {
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
    }
    const stored = await sharedDb()
      .select()
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, user.id));
    const hasher = createRecoveryCodeHasher(validEnvSource().ENCRYPTION_KEY as string);
    expect(stored.map((row) => row.codeHash).sort()).toEqual(
      codes.map((code) => hasher.hash(code)).sort(),
    );
    const [firstCode = ''] = codes;
    expect(JSON.stringify(stored)).not.toContain(firstCode.replace('-', ''));
  });

  it('SEG-04 sets rb_session HttpOnly SameSite=Strict Path=/ and stores only the token hash', async () => {
    const response = await signup(validSignupBody());

    const cookie = sessionCookie(response);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=2592000');
    expect(cookie).not.toContain('Domain');
    expect(cookie).not.toContain('Secure');
    const token = cookieToken(cookie);
    const session = await sessionOf(parseSignup(response).user.id);
    expect(session.tokenHash).toBe(hashToken(token));
    expect(session.tokenHash).not.toBe(token);
  });

  it('SEG-04 sets Secure in the production configuration', async () => {
    const app = buildTestApp(
      {},
      {
        NODE_ENV: 'production',
        LLM_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'key',
        GEMINI_CHAT_MODELS: 'chat',
        GEMINI_EMBED_MODEL: 'embed',
      },
    );

    const response = await signup(validSignupBody(), {}, app);

    expect(sessionCookie(response)).toContain('Secure');
  });

  it('SEG-05 sign-up without Origin is rejected', async () => {
    const response = await request(buildTestApp()).post('/api/auth/signup').send(validSignupBody());

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('SEG-03 never returns the password hash or the token hash', async () => {
    const response = await signup(validSignupBody());

    const { user: profile } = parseSignup(response);
    const session = await sessionOf(profile.id);
    const user = only(await sharedDb().select().from(users).where(eq(users.id, profile.id)));
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain(user.passwordHash);
    expect(serialized).not.toContain(session.tokenHash);
    expect(profile).not.toHaveProperty('passwordHash');
  });
});
