import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import {
  DEMO_ACCOUNT_EMAIL,
  DEMO_LOGIN_RATE_LIMIT,
  DEMO_MAX_ACTIVE_SESSIONS,
} from '../../../src/config/demo.js';
import { memberships, organizations, sessions, users } from '../../../src/database/schema/index.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { cookieToken, sessionCookie, signUp, TEST_PASSWORD } from '../../helpers/auth.js';
import { createFastPasswordHasher } from '../../helpers/fast-password-hasher.js';
import { seedDemoAccount } from '../../helpers/demo-rows.js';
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const START = new Date('2026-05-01T00:00:00.000Z');

let now = START;
let testIndex = 0;

beforeEach(() => {
  testIndex += 1;
  now = new Date(START.getTime() + testIndex * 2 * DAY_MS);
});

const demoApp = (overrides: Parameters<typeof buildTestApp>[0] = {}, demoEnabled = true) =>
  buildTestApp({ clock: () => now, ...overrides }, { DEMO_ENABLED: String(demoEnabled) });

const postDemo = (app: ReturnType<typeof buildTestApp>, origin: string | null = webOrigin) => {
  const call = request(app).post('/api/auth/demo');
  return origin ? call.set('Origin', origin) : call;
};

const getMe = (app: ReturnType<typeof buildTestApp>, cookie: string) =>
  request(app).get('/api/me').set('Cookie', cookie);

const demoCookie = async (app: ReturnType<typeof buildTestApp>) => {
  const response = await postDemo(app);
  return sessionCookie(response).split(';')[0] ?? '';
};

describe('POST /api/auth/demo', () => {
  it('RF-UI-06 POST /api/auth/demo signs in as the demo agent of the demo organization', async () => {
    const { userId, organizationId } = await seedDemoAccount(sharedDb());
    const app = demoApp();

    const response = await postDemo(app);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      user: { id: userId, email: DEMO_ACCOUNT_EMAIL, isDemo: true },
      organizationId,
    });
    const header = sessionCookie(response);
    expect(header).toContain('HttpOnly');
    expect(header).toContain(`Max-Age=${String((8 * HOUR_MS) / 1000)}`);
    const me = await getMe(app, header.split(';')[0] ?? '');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      user: { isDemo: true },
      memberships: [{ role: 'agent', organization: { id: organizationId, isDemo: true } }],
    });
  });

  it('RF-UI-06 a regular user and organization report isDemo false on /api/me', async () => {
    const app = demoApp();
    const { cookie } = await signUp(app);

    const me = await getMe(app, cookie);

    expect(me.body).toMatchObject({
      user: { isDemo: false },
      memberships: [{ organization: { isDemo: false } }],
    });
  });

  it('RF-UI-06 DEMO_ENABLED=false answers NOT_FOUND', async () => {
    await seedDemoAccount(sharedDb());

    const response = await postDemo(demoApp({}, false));

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RF-UI-06 a missing demo membership answers NOT_FOUND', async () => {
    await seedDemoAccount(sharedDb(), { withMembership: false });

    const response = await postDemo(demoApp());

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RF-UI-06 a missing demo user answers NOT_FOUND', async () => {
    await seedDemoAccount(sharedDb());
    await sharedDb()
      .update(users)
      .set({ email: `retired-${String(testIndex)}@example.com` })
      .where(eq(users.email, DEMO_ACCOUNT_EMAIL));

    const response = await postDemo(demoApp());

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    await seedDemoAccount(sharedDb());
  });

  it('RF-UI-06 a demo membership only in a regular organization answers NOT_FOUND', async () => {
    const { userId } = await seedDemoAccount(sharedDb(), { withMembership: false });
    const regular = only(
      await sharedDb().insert(organizations).values(buildOrganization()).returning(),
    );
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(regular.id, userId, 'agent'));

    const response = await postDemo(demoApp());

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RF-UI-06 a deleted demo organization answers NOT_FOUND', async () => {
    const { organizationId } = await seedDemoAccount(sharedDb());
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: now })
      .where(eq(organizations.id, organizationId));

    const response = await postDemo(demoApp());

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RF-UI-06 a demo email owned by a non-demo user answers NOT_FOUND', async () => {
    const { userId } = await seedDemoAccount(sharedDb());
    await sharedDb().update(users).set({ isDemo: false }).where(eq(users.id, userId));

    const response = await postDemo(demoApp());
    await sharedDb().update(users).set({ isDemo: true }).where(eq(users.id, userId));

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SEG-20 the 201st demo session drops the sockets of the evicted session', async () => {
    const { userId } = await seedDemoAccount(sharedDb());
    const spy = createRealtimeSpy();
    const rows = Array.from({ length: DEMO_MAX_ACTIVE_SESSIONS }, (_, index) => ({
      id: uuidv7(),
      userId,
      tokenHash: `demo-eviction-${uuidv7()}`,
      createdAt: new Date(now.getTime() - (DEMO_MAX_ACTIVE_SESSIONS - index) * 1000),
      lastUsedAt: new Date(now.getTime() - (DEMO_MAX_ACTIVE_SESSIONS - index) * 1000),
      expiresAt: new Date(now.getTime() + 8 * HOUR_MS),
    }));
    await sharedDb().insert(sessions).values(rows);

    const response = await postDemo(demoApp({ realtime: spy.realtime }));

    expect(response.status).toBe(200);
    expect(spy.sessionDisconnections).toEqual([rows[0]?.id]);
  });

  it('SEG-05 a demo login from another Origin answers ORIGIN_NOT_ALLOWED', async () => {
    await seedDemoAccount(sharedDb());

    const response = await postDemo(demoApp(), 'http://evil.example');

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('SEG-20 the eleventh demo login from one IP within an hour answers RATE_LIMITED', async () => {
    await seedDemoAccount(sharedDb());
    const app = demoApp();

    for (let attempt = 0; attempt < DEMO_LOGIN_RATE_LIMIT.limit; attempt += 1) {
      expect((await postDemo(app)).status).toBe(200);
    }
    const response = await postDemo(app);

    expect(response.status).toBe(429);
    expect(response.body).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('SEG-04 a demo session expires after 2 hours idle', async () => {
    await seedDemoAccount(sharedDb());
    const app = demoApp();
    const cookie = await demoCookie(app);

    now = new Date(now.getTime() + 2 * HOUR_MS - 60_000);
    expect((await getMe(app, cookie)).status).toBe(200);
    now = new Date(now.getTime() + 2 * HOUR_MS + 60_000);
    const expired = await getMe(app, cookie);

    expect(expired.status).toBe(401);
    expect(expired.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('SEG-04 a demo session expires after 8 hours in total even when used', async () => {
    await seedDemoAccount(sharedDb());
    const app = demoApp();
    const cookie = await demoCookie(app);
    const login = now;

    for (const hours of [1.5, 3, 4.5, 6, 7.5]) {
      now = new Date(login.getTime() + hours * HOUR_MS);
      expect((await getMe(app, cookie)).status).toBe(200);
    }
    now = new Date(login.getTime() + 8 * HOUR_MS + 60_000);

    expect((await getMe(app, cookie)).status).toBe(401);
  });

  it('RF-UI-06 regular users keep their multi-day idle and 30 days absolute limits', async () => {
    const app = demoApp();
    const { cookie, body } = await signUp(app);

    now = new Date(now.getTime() + 6 * DAY_MS);
    expect((await getMe(app, cookie)).status).toBe(200);
    const row = only(
      await sharedDb().select().from(sessions).where(eq(sessions.userId, body.user.id)),
    );

    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(30 * DAY_MS);
  });

  it('SEG-20 the user rate limit is counted per session for the demo user', async () => {
    await seedDemoAccount(sharedDb());
    const app = demoApp({ userRateLimit: { windowMs: 60_000, limit: 2 } });
    const first = await demoCookie(app);
    const second = await demoCookie(app);

    await getMe(app, first);
    await getMe(app, first);
    const limited = await getMe(app, first);
    const other = await getMe(app, second);

    expect(limited.status).toBe(429);
    expect(other.status).toBe(200);
  });

  it('SEG-20 the user rate limit stays counted per user for regular users', async () => {
    const app = demoApp({ userRateLimit: { windowMs: 60_000, limit: 2 } });
    const { cookie, body } = await signUp(app);
    const login = await request(app)
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ email: body.user.email, password: TEST_PASSWORD });
    const secondCookie = sessionCookie(login).split(';')[0] ?? '';

    await getMe(app, cookie);
    await getMe(app, cookie);
    const limited = await getMe(app, secondCookie);

    expect(limited.status).toBe(429);
  });

  it('SEG-04 stores only the hash of the demo session token', async () => {
    const { userId } = await seedDemoAccount(sharedDb());
    const response = await postDemo(demoApp());

    const token = cookieToken(sessionCookie(response).split(';')[0] ?? '');
    const rows = await sharedDb().select().from(sessions).where(eq(sessions.userId, userId));

    expect(rows.map((row) => row.tokenHash)).toContain(hashToken(token));
  });

  it('RF-UI-06 a password login for the demo email answers INVALID_CREDENTIALS', async () => {
    const { userId } = await seedDemoAccount(sharedDb());
    const app = demoApp();
    const hash = await createFastPasswordHasher().hash(TEST_PASSWORD);
    await sharedDb().update(users).set({ passwordHash: hash }).where(eq(users.id, userId));

    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', webOrigin)
      .send({ email: DEMO_ACCOUNT_EMAIL, password: TEST_PASSWORD });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });
});
