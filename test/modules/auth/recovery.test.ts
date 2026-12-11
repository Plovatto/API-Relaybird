import { and, eq, isNull } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  loginFailures,
  recoveryCodes,
  sessions,
  users,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { cookieToken, sessionCookie, signUp, TEST_PASSWORD } from '../../helpers/auth.js';

const NEW_PASSWORD = 'Another-Strong-Pass-77';

const postRecover = (app: Express, body: object) =>
  request(app).post('/api/auth/recover').set('Origin', webOrigin).send(body);

const postRegenerate = (app: Express, body: object, cookie?: string) => {
  const call = request(app).post('/api/me/recovery-codes').set('Origin', webOrigin);
  return (cookie ? call.set('Cookie', cookie) : call).send(body);
};

const postLogin = (app: Express, email: string, password: string) =>
  request(app).post('/api/auth/login').set('Origin', webOrigin).send({ email, password });

const activeSessionCount = async (userId: string) =>
  (
    await sharedDb()
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
  ).length;

const unusedCodeCount = async (userId: string) =>
  (
    await sharedDb()
      .select()
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)))
  ).length;

describe('POST /api/auth/recover', () => {
  it('RF-UI-06 recovery for a demo user answers INVALID_RECOVERY_CODE even with a valid code', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);
    const [code = ''] = body.recoveryCodes;
    await sharedDb().update(users).set({ isDemo: true }).where(eq(users.id, body.user.id));

    const response = await postRecover(app, {
      email: body.user.email,
      code,
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_RECOVERY_CODE' });
    expect(await unusedCodeCount(body.user.id)).toBe(body.recoveryCodes.length);
  });

  it('RF-AUTH-07 recovers access with a valid code and a new password', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);
    const [code = ''] = body.recoveryCodes;

    const response = await postRecover(app, {
      email: body.user.email,
      code,
      newPassword: NEW_PASSWORD,
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: body.user, remainingCodes: 7 });
    expect(sessionCookie(response)).toContain('HttpOnly');
    expect((await postLogin(app, body.user.email, NEW_PASSWORD)).status).toBe(200);
    expect((await postLogin(app, body.user.email, TEST_PASSWORD)).status).toBe(401);
  });

  it('RF-AUTH-07 a used code cannot be used again', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);
    const [code = ''] = body.recoveryCodes;
    await postRecover(app, { email: body.user.email, code, newPassword: NEW_PASSWORD });

    const second = await postRecover(app, {
      email: body.user.email,
      code,
      newPassword: 'Yet-Another-Pass-88',
    });

    expect(second.status).toBe(401);
    expect(second.body).toMatchObject({ code: 'INVALID_RECOVERY_CODE' });
    expect((await postLogin(app, body.user.email, NEW_PASSWORD)).status).toBe(200);
  });

  it('SEG-04 recovery revokes every previous session', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);
    const other = await postLogin(app, body.user.email, TEST_PASSWORD);
    const otherCookie = sessionCookie(other).split(';')[0] ?? '';
    const [code = ''] = body.recoveryCodes;

    const response = await postRecover(app, {
      email: body.user.email,
      code,
      newPassword: NEW_PASSWORD,
    });

    const newCookie = sessionCookie(response).split(';')[0] ?? '';
    expect(cookieToken(newCookie)).not.toBe(cookieToken(cookie));
    expect((await request(app).get('/api/me').set('Cookie', cookie)).status).toBe(401);
    expect((await request(app).get('/api/me').set('Cookie', otherCookie)).status).toBe(401);
    expect((await request(app).get('/api/me').set('Cookie', newCookie)).status).toBe(200);
    expect(await activeSessionCount(body.user.id)).toBe(1);
  });

  it('RF-AUTH-07 wrong code and unknown email give the same INVALID_RECOVERY_CODE', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);
    const [code = ''] = body.recoveryCodes;

    const wrongCode = await postRecover(app, {
      email: body.user.email,
      code: 'AAAAA-AAAAA',
      newPassword: NEW_PASSWORD,
    });
    const unknownEmail = await postRecover(app, {
      email: `nobody-${body.user.id}@example.com`,
      code,
      newPassword: NEW_PASSWORD,
    });

    expect(wrongCode.status).toBe(401);
    expect(wrongCode.body).toMatchObject({ code: 'INVALID_RECOVERY_CODE' });
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongCode.body);
  });

  it('RF-AUTH-07 accepts the code in lowercase, with spaces or without the hyphen', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);
    const [first = '', second = '', third = ''] = body.recoveryCodes;
    const variants = [first.toLowerCase(), second.replace('-', ' '), third.replace('-', '')];

    for (const code of variants) {
      const response = await postRecover(app, {
        email: body.user.email,
        code: `  ${code} `,
        newPassword: NEW_PASSWORD,
      });
      expect(response.status).toBe(200);
    }
    expect(await unusedCodeCount(body.user.id)).toBe(5);
  });

  it('RF-AUTH-07 a common or short new password is rejected before any code is spent', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);
    const [code = ''] = body.recoveryCodes;

    const common = await postRecover(app, {
      email: body.user.email,
      code,
      newPassword: '1234567890',
    });
    const short = await postRecover(app, { email: body.user.email, code, newPassword: 'short' });

    expect(common.status).toBe(400);
    expect(common.body).toMatchObject({ code: 'PASSWORD_TOO_COMMON' });
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await unusedCodeCount(body.user.id)).toBe(8);
    expect(
      await sharedDb().select().from(loginFailures).where(eq(loginFailures.email, body.user.email)),
    ).toHaveLength(0);
  });

  it('RF-AUTH-07 remainingCodes decreases with every recovery', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);

    const remaining: number[] = [];
    for (const code of body.recoveryCodes.slice(0, 3)) {
      const response = await postRecover(app, {
        email: body.user.email,
        code,
        newPassword: NEW_PASSWORD,
      });
      remaining.push((response.body as { remainingCodes: number }).remainingCodes);
    }

    expect(remaining).toEqual([7, 6, 5]);
  });

  it('SEG-03 five wrong codes lock the email even for the right code', async () => {
    const app = buildTestApp();
    const { body } = await signUp(app);
    const [code = ''] = body.recoveryCodes;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await postRecover(app, {
        email: body.user.email,
        code: 'AAAAA-AAAAA',
        newPassword: NEW_PASSWORD,
      });
      expect(response.status).toBe(401);
    }
    const locked = await postRecover(app, {
      email: body.user.email,
      code,
      newPassword: NEW_PASSWORD,
    });

    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ code: 'ACCOUNT_LOCKED' });
    expect(await unusedCodeCount(body.user.id)).toBe(8);
  });
});

describe('POST /api/me/recovery-codes', () => {
  it('RF-AUTH-02 generating a new set invalidates the previous codes', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);

    const response = await postRegenerate(app, { password: TEST_PASSWORD }, cookie);

    expect(response.status).toBe(200);
    const fresh = (response.body as { recoveryCodes: string[] }).recoveryCodes;
    expect(fresh).toHaveLength(8);
    expect(fresh.every((code) => /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(code))).toBe(true);
    expect(fresh.some((code) => body.recoveryCodes.includes(code))).toBe(false);
    expect(await unusedCodeCount(body.user.id)).toBe(8);

    const old = await postRecover(app, {
      email: body.user.email,
      code: body.recoveryCodes[0],
      newPassword: NEW_PASSWORD,
    });
    expect(old.status).toBe(401);
    const current = await postRecover(app, {
      email: body.user.email,
      code: fresh[0],
      newPassword: NEW_PASSWORD,
    });
    expect(current.status).toBe(200);
  });

  it('RF-AUTH-02 a wrong password answers INVALID_CREDENTIALS, counts a failure and keeps the codes', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);

    const response = await postRegenerate(app, { password: 'wrong-password-123' }, cookie);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const failures = await sharedDb()
      .select()
      .from(loginFailures)
      .where(eq(loginFailures.email, body.user.email));
    expect(failures.map((row) => row.kind)).toEqual(['confirmation']);
    expect(await unusedCodeCount(body.user.id)).toBe(8);
  });

  it('answers 401 without a session', async () => {
    const app = buildTestApp();

    const response = await postRegenerate(app, { password: TEST_PASSWORD });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});
