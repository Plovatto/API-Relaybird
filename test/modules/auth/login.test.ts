import { and, eq, isNull } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loginFailures, sessions, users } from '../../../src/database/schema/index.js';
import type { PasswordHasher } from '../../../src/lib/password.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createFastPasswordHasher } from '../../helpers/fast-password-hasher.js';
import { cookieToken, sessionCookie, signUp, TEST_PASSWORD } from '../../helpers/auth.js';
import { only } from '../../helpers/rows.js';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const START = new Date('2026-04-01T00:00:00.000Z');

let now = START;
let testIndex = 0;

beforeEach(() => {
  testIndex += 1;
  now = new Date(START.getTime() + testIndex * 2 * DAY_MS);
});

const appWithClock = (hasher?: PasswordHasher) =>
  buildTestApp({ clock: () => now, ...(hasher ? { passwordHasher: hasher } : {}) });

const postLogin = (app: ReturnType<typeof buildTestApp>, body: object, origin = true) => {
  const call = request(app).post('/api/auth/login');
  return (origin ? call.set('Origin', webOrigin) : call).send(body);
};

const wrongLogin = (app: ReturnType<typeof buildTestApp>, email: string) =>
  postLogin(app, { email, password: 'wrong-password-123' });

const activeSessions = async (userId: string) =>
  sharedDb()
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

describe('POST /api/auth/login', () => {
  it('RF-AUTH-03 logs in with the right password and issues a new session token', async () => {
    const app = appWithClock();
    const { body, token: signupToken } = await signUp(app);

    const response = await postLogin(app, { email: body.user.email, password: TEST_PASSWORD });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: body.user });
    const loginToken = cookieToken(sessionCookie(response).split(';')[0] ?? '');
    expect(loginToken).not.toBe(signupToken);
    const rows = await sharedDb().select().from(sessions).where(eq(sessions.userId, body.user.id));
    expect(rows.map((row) => row.tokenHash)).toContain(hashToken(loginToken));
  });

  it('RF-AUTH-03 normalizes the email before looking it up', async () => {
    const app = appWithClock();
    const { body } = await signUp(app);

    const response = await postLogin(app, {
      email: `  ${body.user.email.toUpperCase()} `,
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(200);
  });

  it('RF-AUTH-03 wrong password and unknown email answer the same INVALID_CREDENTIALS body', async () => {
    const app = appWithClock();
    const { body } = await signUp(app);

    const wrongPassword = await wrongLogin(app, body.user.email);
    const unknownEmail = await wrongLogin(app, `nobody-${String(testIndex)}@example.com`);

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it('SEG-03 unknown email runs a dummy scrypt verification', async () => {
    const real = createFastPasswordHasher();
    const verify = vi.spyOn(real, 'verify');
    const verifyDummy = vi.spyOn(real, 'verifyDummy');
    const app = appWithClock(real);
    const { body } = await signUp(app);

    await wrongLogin(app, body.user.email);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verifyDummy).not.toHaveBeenCalled();

    await wrongLogin(app, `ghost-${String(testIndex)}@example.com`);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verifyDummy).toHaveBeenCalledTimes(1);
  });

  it('RF-AUTH-03 rejects deleted users', async () => {
    const app = appWithClock();
    const { body } = await signUp(app);
    await sharedDb().update(users).set({ deletedAt: now }).where(eq(users.id, body.user.id));

    const response = await postLogin(app, { email: body.user.email, password: TEST_PASSWORD });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('RF-AUTH-03 rejects an empty body with VALIDATION_FAILED', async () => {
    const response = await postLogin(appWithClock(), { email: '', password: '' });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-05 login without Origin is rejected', async () => {
    const response = await postLogin(
      appWithClock(),
      { email: 'a@example.com', password: TEST_PASSWORD },
      false,
    );

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('SEG-04 login rotates the token: the previous cookie of the same browser is not reused', async () => {
    const app = appWithClock();
    const { body, token: signupToken } = await signUp(app);

    const response = await postLogin(app, { email: body.user.email, password: TEST_PASSWORD });

    const loginToken = cookieToken(sessionCookie(response).split(';')[0] ?? '');
    expect(loginToken).not.toBe(signupToken);
    expect(await activeSessions(body.user.id)).toHaveLength(2);
  });
});

describe('login lockout', () => {
  it('SEG-03 locks an email for 15 minutes after 5 failures in 15 minutes', async () => {
    const app = appWithClock();
    const { body } = await signUp(app);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      now = new Date(now.getTime() + MINUTE_MS);
      expect((await wrongLogin(app, body.user.email)).status).toBe(401);
    }

    const locked = await wrongLogin(app, body.user.email);

    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({
      code: 'ACCOUNT_LOCKED',
      details: { retryAfterSeconds: 15 * 60 },
    });
    expect(locked.headers['retry-after']).toBe(String(15 * 60));
  });

  it('SEG-03 lock answers ACCOUNT_LOCKED with Retry-After even with the right password', async () => {
    const app = appWithClock();
    const { body } = await signUp(app);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await wrongLogin(app, body.user.email);
    }
    now = new Date(now.getTime() + 5 * MINUTE_MS);

    const response = await postLogin(app, { email: body.user.email, password: TEST_PASSWORD });

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({
      code: 'ACCOUNT_LOCKED',
      details: { retryAfterSeconds: 10 * 60 },
    });
    expect(response.headers['retry-after']).toBe(String(10 * 60));
  });

  it('SEG-03 lock lifts after 15 minutes', async () => {
    const app = appWithClock();
    const { body } = await signUp(app);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await wrongLogin(app, body.user.email);
    }
    now = new Date(now.getTime() + 15 * MINUTE_MS);

    const response = await postLogin(app, { email: body.user.email, password: TEST_PASSWORD });

    expect(response.status).toBe(200);
  });

  it('SEG-03 failures for a non-existent email lock it too', async () => {
    const app = appWithClock();
    const email = `ghost-${String(testIndex)}@example.com`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await wrongLogin(app, email);
    }

    const response = await wrongLogin(app, email);

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({ code: 'ACCOUNT_LOCKED' });
  });

  it('SEG-03 failures older than 15 minutes do not count', async () => {
    const app = appWithClock();
    const { body } = await signUp(app);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await wrongLogin(app, body.user.email);
    }
    now = new Date(now.getTime() + 15 * MINUTE_MS);

    const response = await wrongLogin(app, body.user.email);

    expect(response.status).toBe(401);
  });

  it('SEG-03 prunes failures older than 24 hours when a new one is recorded', async () => {
    const app = appWithClock();
    const email = `ghost-${String(testIndex)}@example.com`;
    await wrongLogin(app, email);
    now = new Date(now.getTime() + 25 * 60 * MINUTE_MS);

    await wrongLogin(app, `other-${String(testIndex)}@example.com`);

    const rows = await sharedDb()
      .select()
      .from(loginFailures)
      .where(eq(loginFailures.email, email));
    expect(rows).toHaveLength(0);
  });

  it('SEG-03 answers RATE_LIMITED after 20 failures from one IP in 15 minutes', async () => {
    const app = appWithClock();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await wrongLogin(app, `ghost-${String(testIndex)}-${String(attempt)}@example.com`);
    }

    const response = await wrongLogin(app, `ghost-${String(testIndex)}-fresh@example.com`);

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    const stored = only(
      await sharedDb()
        .select()
        .from(loginFailures)
        .where(eq(loginFailures.email, `ghost-${String(testIndex)}-0@example.com`)),
    );
    expect(stored.kind).toBe('login');
  });
});

describe('POST /api/auth/logout', () => {
  const postLogout = (app: ReturnType<typeof buildTestApp>, cookie?: string) => {
    const call = request(app).post('/api/auth/logout').set('Origin', webOrigin);
    return cookie ? call.set('Cookie', cookie) : call;
  };

  it('RF-AUTH-06 logout revokes the session in the database and clears the cookie', async () => {
    const app = appWithClock();
    const { body, cookie, token } = await signUp(app);

    const response = await postLogout(app, cookie);

    expect(response.status).toBe(204);
    expect(sessionCookie(response)).toMatch(/^rb_session=;/);
    const row = only(
      await sharedDb()
        .select()
        .from(sessions)
        .where(eq(sessions.tokenHash, hashToken(token))),
    );
    expect(row.revokedAt).toEqual(now);
    expect(row.userId).toBe(body.user.id);
    const me = await request(app).get('/api/me').set('Cookie', cookie);
    expect(me.status).toBe(401);
  });

  it('RF-AUTH-06 logout without a cookie answers 204', async () => {
    const response = await postLogout(appWithClock());

    expect(response.status).toBe(204);
    expect(sessionCookie(response)).toMatch(/^rb_session=;/);
  });

  it('RF-AUTH-06 logout with an unknown token answers 204', async () => {
    const response = await postLogout(appWithClock(), 'rb_session=unknown-token');

    expect(response.status).toBe(204);
  });
});
