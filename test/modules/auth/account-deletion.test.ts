import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  memberships,
  organizations,
  recoveryCodes,
  sessions,
  users,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { postSignup, signUp, TEST_PASSWORD, validSignupBody } from '../../helpers/auth.js';
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

const deleteAccount = (app: ReturnType<typeof buildTestApp>, cookie: string, password: string) =>
  request(app).delete('/api/me').set('Origin', webOrigin).set('Cookie', cookie).send({ password });

const signUpWithoutOwnedOrganization = async (app: ReturnType<typeof buildTestApp>) => {
  const account = await signUp(app);
  const db = sharedDb();
  const own = only(
    await db.select().from(memberships).where(eq(memberships.userId, account.body.user.id)),
  );
  await db
    .update(organizations)
    .set({ deletedAt: new Date() })
    .where(eq(organizations.id, own.organizationId));
  const other = buildOrganization();
  await db.insert(organizations).values(other);
  await db.insert(memberships).values(buildMembership(other.id, account.body.user.id, 'agent'));
  return account;
};

describe('DELETE /api/me', () => {
  it('RF-AUTH-10 deletes the account, its sessions and memberships after the password check', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUpWithoutOwnedOrganization(app);
    const db = sharedDb();

    const response = await deleteAccount(app, cookie, TEST_PASSWORD);

    expect(response.status).toBe(204);
    expect(String(response.headers['set-cookie'])).toContain('rb_session=;');
    expect(await db.select().from(memberships).where(eq(memberships.userId, body.user.id))).toEqual(
      [],
    );
    expect(await db.select().from(sessions).where(eq(sessions.userId, body.user.id))).toEqual([]);
    expect(
      await db.select().from(recoveryCodes).where(eq(recoveryCodes.userId, body.user.id)),
    ).toEqual([]);
  });

  it('RN-02 an owner cannot delete the account before transferring or deleting the organization', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);

    const response = await deleteAccount(app, cookie, TEST_PASSWORD);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'OWNER_REQUIRED' });
    const stored = only(await sharedDb().select().from(users).where(eq(users.id, body.user.id)));
    expect(stored.deletedAt).toBeNull();
    expect(stored.email).toBe(body.user.email);
  });

  it('answers INVALID_CREDENTIALS for a wrong password and keeps the account', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUpWithoutOwnedOrganization(app);

    const response = await deleteAccount(app, cookie, 'wrong-password-123');

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const stored = only(await sharedDb().select().from(users).where(eq(users.id, body.user.id)));
    expect(stored.deletedAt).toBeNull();
  });

  it('rejects an unauthenticated request and a missing password', async () => {
    const app = buildTestApp();
    const { cookie } = await signUp(app);

    const anonymous = await request(app)
      .delete('/api/me')
      .set('Origin', webOrigin)
      .send({ password: TEST_PASSWORD });
    const missing = await request(app)
      .delete('/api/me')
      .set('Origin', webOrigin)
      .set('Cookie', cookie)
      .send({});

    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('answers 401 to the old cookie afterwards', async () => {
    const app = buildTestApp();
    const { cookie } = await signUpWithoutOwnedOrganization(app);
    await deleteAccount(app, cookie, TEST_PASSWORD);

    const response = await request(app).get('/api/me').set('Cookie', cookie);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('lets the freed email sign up again', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUpWithoutOwnedOrganization(app);
    await deleteAccount(app, cookie, TEST_PASSWORD);

    const again = await postSignup(app, validSignupBody({ email: body.user.email }));

    expect(again.status).toBe(201);
  });

  it('leaves no name or email of the deleted user in users', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUpWithoutOwnedOrganization(app);
    await deleteAccount(app, cookie, TEST_PASSWORD);

    const stored = only(await sharedDb().select().from(users).where(eq(users.id, body.user.id)));

    expect(stored.email).toBe(`deleted+${body.user.id}@invalid`);
    expect(stored.name).toBe('');
    expect(stored.passwordHash).toBe('');
    expect(stored.deletedAt).toBeInstanceOf(Date);
  });
});
