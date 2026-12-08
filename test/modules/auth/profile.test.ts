import { and, eq, isNull } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { loginFailures, sessions } from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { cookieToken, sessionCookie, signUp, TEST_PASSWORD } from '../../helpers/auth.js';

const DAY_MS = 86_400_000;
const START = new Date('2026-05-01T00:00:00.000Z');
const NEW_PASSWORD = 'Another-Passphrase-77';

let now = START;
let testIndex = 0;

beforeEach(() => {
  testIndex += 1;
  now = new Date(START.getTime() + testIndex * 2 * DAY_MS);
});

const appWithClock = () => buildTestApp({ clock: () => now });

const patchMe = (app: Express, body: object, cookie?: string, origin = true) => {
  let call = request(app).patch('/api/me');
  if (origin) call = call.set('Origin', webOrigin);
  if (cookie) call = call.set('Cookie', cookie);
  return call.send(body);
};

const postPassword = (app: Express, body: object, cookie?: string) => {
  const call = request(app).post('/api/me/password').set('Origin', webOrigin);
  return (cookie ? call.set('Cookie', cookie) : call).send(body);
};

const getMe = (app: Express, cookie: string) => request(app).get('/api/me').set('Cookie', cookie);

const login = (app: Express, email: string, password: string) =>
  request(app).post('/api/auth/login').set('Origin', webOrigin).send({ email, password });

describe('profile editing', () => {
  it('RF-AUTH-09 updates name, locale and theme', async () => {
    const app = appWithClock();
    const { cookie } = await signUp(app);

    const response = await patchMe(
      app,
      { name: '  Beatriz Lima ', locale: 'pt', theme: 'dark' },
      cookie,
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      user: { name: 'Beatriz Lima', locale: 'pt', theme: 'dark' },
    });
    const me = await getMe(app, cookie);
    expect(me.body).toMatchObject({ user: { name: 'Beatriz Lima', locale: 'pt', theme: 'dark' } });
  });

  it('RF-AUTH-09 changes one field and leaves the others untouched', async () => {
    const app = appWithClock();
    const { cookie, body } = await signUp(app, { name: 'Ana Souza' });

    const response = await patchMe(app, { theme: 'light' }, cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      user: { id: body.user.id, name: 'Ana Souza', theme: 'light' },
    });
  });

  it.each([
    ['an empty body', {}],
    ['an invalid theme', { theme: 'sepia' }],
    ['an invalid locale', { locale: 'fr' }],
    ['a one-letter name', { name: 'A' }],
    ['a name over 80 characters', { name: 'a'.repeat(81) }],
  ])('RF-AUTH-09 refuses %s with VALIDATION_FAILED', async (_label, payload) => {
    const app = appWithClock();
    const { cookie } = await signUp(app);

    const response = await patchMe(app, payload, cookie);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-05 rejects PATCH /api/me without an allowed Origin', async () => {
    const app = appWithClock();
    const { cookie } = await signUp(app);

    const response = await patchMe(app, { theme: 'dark' }, cookie, false);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('answers 401 UNAUTHENTICATED without a session', async () => {
    const response = await patchMe(appWithClock(), { theme: 'dark' });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});

describe('password change', () => {
  it('RF-AUTH-08 changes the password with the current one and logs in with the new one', async () => {
    const app = appWithClock();
    const { cookie, body } = await signUp(app);

    const response = await postPassword(
      app,
      { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ user: { id: body.user.id } });
    expect((await login(app, body.user.email, NEW_PASSWORD)).status).toBe(200);
    const old = await login(app, body.user.email, TEST_PASSWORD);
    expect(old.status).toBe(401);
    expect(old.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('SEG-04 password change revokes the other sessions and rotates the current token', async () => {
    const app = appWithClock();
    const { cookie, token, body } = await signUp(app);
    const other = await login(app, body.user.email, TEST_PASSWORD);
    const otherCookie = sessionCookie(other).split(';')[0] ?? '';

    const response = await postPassword(
      app,
      { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
    );

    const fresh = sessionCookie(response).split(';')[0] ?? '';
    expect(cookieToken(fresh)).not.toBe(token);
    expect((await getMe(app, cookie)).status).toBe(401);
    expect((await getMe(app, otherCookie)).status).toBe(401);
    expect((await getMe(app, fresh)).status).toBe(200);
    const active = await sharedDb()
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, body.user.id), isNull(sessions.revokedAt)));
    expect(active).toHaveLength(1);
  });

  it('answers INVALID_CREDENTIALS for a wrong current password and counts it toward the lock', async () => {
    const app = appWithClock();
    const { cookie, body } = await signUp(app);

    const response = await postPassword(
      app,
      { currentPassword: 'not-the-password-1', newPassword: NEW_PASSWORD },
      cookie,
    );

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const failures = await sharedDb()
      .select()
      .from(loginFailures)
      .where(and(eq(loginFailures.email, body.user.email), eq(loginFailures.kind, 'confirmation')));
    expect(failures).toHaveLength(1);
    expect((await getMe(app, cookie)).status).toBe(200);
  });

  it('SEG-03 locks the account after repeated wrong confirmations', async () => {
    const app = appWithClock();
    const { cookie } = await signUp(app);
    const attempt = () =>
      postPassword(
        app,
        { currentPassword: 'not-the-password-1', newPassword: NEW_PASSWORD },
        cookie,
      );

    for (let index = 0; index < 5; index += 1) {
      expect((await attempt()).status).toBe(401);
    }
    const locked = await postPassword(
      app,
      { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
    );

    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ code: 'ACCOUNT_LOCKED' });
  });

  it('refuses a common new password with PASSWORD_TOO_COMMON', async () => {
    const app = appWithClock();
    const { cookie } = await signUp(app);

    const response = await postPassword(
      app,
      { currentPassword: TEST_PASSWORD, newPassword: '1234567890' },
      cookie,
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'PASSWORD_TOO_COMMON' });
    expect((await getMe(app, cookie)).status).toBe(200);
  });

  it.each([
    ['a short new password', { currentPassword: TEST_PASSWORD, newPassword: 'short' }],
    ['a missing current password', { newPassword: NEW_PASSWORD }],
  ])('refuses %s with VALIDATION_FAILED', async (_label, payload) => {
    const app = appWithClock();
    const { cookie } = await signUp(app);

    const response = await postPassword(app, payload, cookie);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SEG-05 rejects the password change without an allowed Origin', async () => {
    const app = appWithClock();
    const { cookie } = await signUp(app);

    const response = await request(app)
      .post('/api/me/password')
      .set('Cookie', cookie)
      .send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('answers 401 UNAUTHENTICATED without a session', async () => {
    const response = await postPassword(appWithClock(), {
      currentPassword: TEST_PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});
