import { eq } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { VISITOR_TOKEN } from '../../../src/config/widget.js';
import { organizations, visitors, widgetSettings } from '../../../src/database/schema/index.js';
import { generateSessionToken, generateVisitorToken, hashToken } from '../../../src/lib/tokens.js';
import { errorHandler } from '../../../src/middleware/error-handler.js';
import { createVisitorAuth, getVisitor } from '../../../src/modules/widget/index.js';
import { sharedDb } from '../../fixtures/app.js';
import { only } from '../../helpers/rows.js';
import { buildPublicKey, seedPublicWidget } from '../../helpers/widget-public-rows.js';
import { buildVisitor } from '../../helpers/widget-rows.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');
const MINUTE_MS = 60_000;

const buildProbe = (clock: () => Date = () => NOW) => {
  const auth = createVisitorAuth({ db: sharedDb(), clock });
  const app = express();
  app.get('/probe', auth.requireVisitor, (req, res) => {
    res.json(getVisitor(req));
  });
  app.use(errorHandler);
  return { app, auth };
};

const seedVisitor = async (overrides: Partial<ReturnType<typeof buildVisitor>> = {}) => {
  const seed = await seedPublicWidget(sharedDb());
  const token = generateVisitorToken();
  const row = buildVisitor(seed.organizationId, {
    tokenHash: hashToken(token),
    locale: 'pt',
    firstSeenAt: NOW,
    lastSeenAt: NOW,
    expiresAt: new Date(NOW.getTime() + VISITOR_TOKEN.ttlMs),
    ...overrides,
  });
  await sharedDb().insert(visitors).values(row);
  return { ...seed, token, row };
};

const probe = (
  app: express.Express,
  { token, publicKey }: { token?: string; publicKey?: string },
) => {
  const call = request(app).get('/probe');
  if (token !== undefined) call.set('Authorization', `Bearer ${token}`);
  if (publicKey !== undefined) call.set('X-Relaybird-Key', publicKey);
  return call;
};

const storedVisitor = async (id: string) =>
  only(await sharedDb().select().from(visitors).where(eq(visitors.id, id)));

describe('visitor authentication', () => {
  it('RF-WID-04 resolves the visitor from the token and the current key', async () => {
    const seeded = await seedVisitor();

    const response = await probe(buildProbe().app, seeded);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      visitorId: seeded.row.id,
      organizationId: seeded.organizationId,
      locale: 'pt',
    });
  });

  it('RN-18 missing, malformed, unknown and foreign tokens answer VISITOR_SESSION_INVALID', async () => {
    const seeded = await seedVisitor();
    const { app } = buildProbe();
    const attempts = [
      { publicKey: seeded.publicKey },
      { token: 'vt_short', publicKey: seeded.publicKey },
      { token: generateVisitorToken(), publicKey: seeded.publicKey },
      { token: generateSessionToken(), publicKey: seeded.publicKey },
      { token: seeded.token.slice(3), publicKey: seeded.publicKey },
      { token: `${seeded.token}A`, publicKey: seeded.publicKey },
    ];

    for (const attempt of attempts) {
      const response = await probe(app, attempt);

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ code: 'VISITOR_SESSION_INVALID' });
    }
  });

  it('RN-18 a wrong authorization scheme answers VISITOR_SESSION_INVALID', async () => {
    const seeded = await seedVisitor();

    const response = await request(buildProbe().app)
      .get('/probe')
      .set('Authorization', `Basic ${seeded.token}`)
      .set('X-Relaybird-Key', seeded.publicKey);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'VISITOR_SESSION_INVALID' });
  });

  it('RN-18 an expired token answers VISITOR_SESSION_INVALID', async () => {
    const seeded = await seedVisitor({ expiresAt: new Date(NOW.getTime()) });

    const response = await probe(buildProbe().app, seeded);

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'VISITOR_SESSION_INVALID' });
  });

  it('RN-19 a valid token with a rotated key answers WIDGET_DISABLED', async () => {
    const seeded = await seedVisitor();
    const { app } = buildProbe();
    const rotated = buildPublicKey();
    await sharedDb()
      .update(widgetSettings)
      .set({ publicKey: rotated })
      .where(eq(widgetSettings.organizationId, seeded.organizationId));

    const oldKey = await probe(app, seeded);
    const newKey = await probe(app, { token: seeded.token, publicKey: rotated });

    expect(oldKey.status).toBe(404);
    expect(oldKey.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    expect(newKey.status).toBe(200);
  });

  it('RN-19 a missing, malformed or other organization key answers WIDGET_DISABLED', async () => {
    const seeded = await seedVisitor();
    const other = await seedPublicWidget(sharedDb());
    const { app } = buildProbe();

    for (const publicKey of [undefined, 'pk_live_short', other.publicKey]) {
      const response = await probe(app, {
        token: seeded.token,
        ...(publicKey === undefined ? {} : { publicKey }),
      });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    }
  });

  it('RN-19 a deleted organization answers WIDGET_DISABLED', async () => {
    const seeded = await seedVisitor();
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: NOW })
      .where(eq(organizations.id, seeded.organizationId));

    const response = await probe(buildProbe().app, seeded);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'WIDGET_DISABLED' });
  });

  it('RN-18 a session that answered an error is not renewed', async () => {
    const stale = new Date(NOW.getTime() - 2 * VISITOR_TOKEN.renewalIntervalMs);
    const seeded = await seedVisitor({ lastSeenAt: stale });

    await probe(buildProbe().app, { token: seeded.token, publicKey: buildPublicKey() });

    expect(await storedVisitor(seeded.row.id)).toMatchObject({ lastSeenAt: stale });
  });

  it('RF-WID-04 renewal moves expires_at at most once per hour', async () => {
    let current = NOW;
    const { app } = buildProbe(() => current);
    const lastSeenAt = new Date(NOW.getTime() - VISITOR_TOKEN.renewalIntervalMs - MINUTE_MS);
    const seeded = await seedVisitor({
      lastSeenAt,
      expiresAt: new Date(lastSeenAt.getTime() + VISITOR_TOKEN.ttlMs),
    });

    await probe(app, seeded);
    const renewed = await storedVisitor(seeded.row.id);
    current = new Date(NOW.getTime() + 10 * MINUTE_MS);
    await probe(app, seeded);
    const untouched = await storedVisitor(seeded.row.id);
    current = new Date(NOW.getTime() + VISITOR_TOKEN.renewalIntervalMs);
    await probe(app, seeded);
    const renewedAgain = await storedVisitor(seeded.row.id);

    expect(renewed).toMatchObject({
      lastSeenAt: NOW,
      expiresAt: new Date(NOW.getTime() + VISITOR_TOKEN.ttlMs),
    });
    expect(untouched.expiresAt).toEqual(renewed.expiresAt);
    expect(untouched.lastSeenAt).toEqual(NOW);
    expect(renewedAgain).toMatchObject({
      lastSeenAt: current,
      expiresAt: new Date(current.getTime() + VISITOR_TOKEN.ttlMs),
    });
  });

  it('RF-WID-04 resolveVisitor serves the socket handshake with the same rules', async () => {
    const seeded = await seedVisitor();
    const { auth } = buildProbe();

    await expect(
      auth.resolveVisitor({ token: seeded.token, publicKey: seeded.publicKey, now: NOW }),
    ).resolves.toEqual({
      visitorId: seeded.row.id,
      organizationId: seeded.organizationId,
      locale: 'pt',
    });
    await expect(
      auth.resolveVisitor({ token: undefined, publicKey: seeded.publicKey, now: NOW }),
    ).rejects.toMatchObject({ status: 401, code: 'VISITOR_SESSION_INVALID' });
    await expect(
      auth.resolveVisitor({ token: seeded.token, publicKey: buildPublicKey(), now: NOW }),
    ).rejects.toMatchObject({ status: 404, code: 'WIDGET_DISABLED' });
    await expect(
      auth.resolveVisitor({
        token: seeded.token,
        publicKey: seeded.publicKey,
        now: new Date(NOW.getTime() + VISITOR_TOKEN.ttlMs + 1),
      }),
    ).rejects.toMatchObject({ status: 401, code: 'VISITOR_SESSION_INVALID' });
  });
});
