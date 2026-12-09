import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { sessions } from '../../../src/database/schema/index.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { createSessionService } from '../../../src/modules/auth/session.service.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';

const DAY_MS = 86_400_000;
const START = new Date('2026-03-01T00:00:00.000Z');

interface SessionItem {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

const listSessions = (app: Express, cookie?: string) => {
  const call = request(app).get('/api/me/sessions');
  return cookie ? call.set('Cookie', cookie) : call;
};

const deleteSession = (app: Express, id: string, cookie?: string) => {
  const call = request(app).delete(`/api/me/sessions/${id}`).set('Origin', webOrigin);
  return cookie ? call.set('Cookie', cookie) : call;
};

const deleteOthers = (app: Express, cookie?: string) => {
  const call = request(app).delete('/api/me/sessions').set('Origin', webOrigin);
  return cookie ? call.set('Cookie', cookie) : call;
};

const items = (response: request.Response): SessionItem[] =>
  (response.body as { items: SessionItem[] }).items;

const addSession = async (
  userId: string,
  client: { userAgent?: string; ip?: string } = {},
  clock: () => Date = () => new Date(),
) => {
  const { token } = await createSessionService({ db: sharedDb(), clock }).create(userId, client);
  return { token, cookie: `rb_session=${token}` };
};

describe('active sessions', () => {
  it('RF-AUTH-05 lists active sessions with browser, approximate IP and last use', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);
    await addSession(body.user.id, { userAgent: 'Firefox/130 (Linux)', ip: '203.0.113.77' });

    const response = await listSessions(app, cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ nextCursor: null });
    expect(items(response)).toHaveLength(2);
    expect(items(response)).toContainEqual({
      id: expect.any(String) as string,
      userAgent: 'Firefox/130 (Linux)',
      ip: '203.0.113.0',
      createdAt: expect.any(String) as string,
      lastUsedAt: expect.any(String) as string,
      current: false,
    });
  });

  it('RF-AUTH-05 flags only the caller session as current', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);
    const other = await addSession(body.user.id);

    const mine = items(await listSessions(app, cookie));
    const theirs = items(await listSessions(app, other.cookie));

    expect(mine.filter((item) => item.current)).toHaveLength(1);
    expect(theirs.filter((item) => item.current)).toHaveLength(1);
    expect(mine.find((item) => item.current)?.id).not.toBe(theirs.find((item) => item.current)?.id);
  });

  it('RF-AUTH-05 does not list revoked, expired or idle sessions nor those of other users', async () => {
    let now = START;
    const app = buildTestApp({ clock: () => now });
    const { body } = await signUp(app);
    const stranger = await signUp(app);
    const revoked = await addSession(body.user.id, {}, () => now);
    await sharedDb()
      .update(sessions)
      .set({ revokedAt: now })
      .where(eq(sessions.tokenHash, hashToken(revoked.token)));
    await addSession(body.user.id, {}, () => new Date(START.getTime() - 8 * DAY_MS));
    const fresh = await addSession(body.user.id, {}, () => now);
    now = new Date(START.getTime() + 60_000);

    const response = await listSessions(app, fresh.cookie);

    expect(response.status).toBe(200);
    expect(items(response)).toHaveLength(2);
    const strangerIds = items(await listSessions(app, stranger.cookie)).map((item) => item.id);
    expect(items(response).some((item) => strangerIds.includes(item.id))).toBe(false);
  });

  it('RF-AUTH-05 answers 401 UNAUTHENTICATED without a session', async () => {
    const response = await listSessions(buildTestApp());

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('SEG-04 revokes one session and its cookie stops working at once', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);
    const other = await addSession(body.user.id);
    const target = items(await listSessions(app, cookie)).find((item) => !item.current);

    const response = await deleteSession(app, target?.id ?? '', cookie);

    expect(response.status).toBe(204);
    expect((await listSessions(app, other.cookie)).status).toBe(401);
    expect((await listSessions(app, cookie)).status).toBe(200);
  });

  it('RF-AUTH-05 revoking the current session clears the cookie', async () => {
    const app = buildTestApp();
    const { cookie } = await signUp(app);
    const current = items(await listSessions(app, cookie)).find((item) => item.current);

    const response = await deleteSession(app, current?.id ?? '', cookie);

    expect(response.status).toBe(204);
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringMatching(/^rb_session=;/)]),
    );
    expect((await listSessions(app, cookie)).status).toBe(401);
  });

  it('SEG-04 answers NOT_FOUND when revoking the session of another user', async () => {
    const app = buildTestApp();
    const victim = await signUp(app);
    const attacker = await signUp(app);
    const victimSession = items(await listSessions(app, victim.cookie))[0];

    const response = await deleteSession(app, victimSession?.id ?? '', attacker.cookie);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    expect((await listSessions(app, victim.cookie)).status).toBe(200);
  });

  it('answers NOT_FOUND for an unknown or malformed session id', async () => {
    const app = buildTestApp();
    const { cookie } = await signUp(app);

    const unknown = await deleteSession(app, '0198f1a0-0000-7000-8000-000000000000', cookie);
    const malformed = await deleteSession(app, 'not-a-uuid', cookie);

    expect(unknown.status).toBe(404);
    expect(unknown.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(malformed.status).toBe(404);
    expect(malformed.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RF-AUTH-05 DELETE /api/me/sessions keeps only the current session', async () => {
    const app = buildTestApp();
    const { body, cookie } = await signUp(app);
    const second = await addSession(body.user.id);
    const third = await addSession(body.user.id);

    const response = await deleteOthers(app, cookie);

    expect(response.status).toBe(204);
    expect((await listSessions(app, second.cookie)).status).toBe(401);
    expect((await listSessions(app, third.cookie)).status).toBe(401);
    const remaining = items(await listSessions(app, cookie));
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({ current: true });
  });

  it('answers 401 UNAUTHENTICATED on both DELETE routes without a session', async () => {
    const app = buildTestApp();

    const one = await deleteSession(app, '0198f1a0-0000-7000-8000-000000000000');
    const others = await deleteOthers(app);

    expect(one.status).toBe(401);
    expect(others.status).toBe(401);
  });

  it('RF-AUTH-05 lists the session routes in the OpenAPI document', async () => {
    const response = await request(buildTestApp()).get('/docs/openapi.json');

    const document = response.body as { paths: Record<string, unknown> };
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining(['/api/me/sessions', '/api/me/sessions/{id}']),
    );
  });
});
