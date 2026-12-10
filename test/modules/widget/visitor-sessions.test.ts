import { eq, getTableColumns } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { VISITOR_SESSION_RATE_LIMIT, VISITOR_TOKEN } from '../../../src/config/widget.js';
import { visitors, widgetSettings } from '../../../src/database/schema/index.js';
import { hashToken, isVisitorToken } from '../../../src/lib/tokens.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { only } from '../../helpers/rows.js';
import { buildPublicKey, seedPublicWidget } from '../../helpers/widget-public-rows.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');
const forwardedIp = '203.0.113.77';

const openSession = (
  app: ReturnType<typeof buildTestApp>,
  body: Record<string, unknown>,
  origin: string | null = webOrigin,
) => {
  const call = request(app).post('/api/widget/sessions').send(body);
  return origin === null ? call : call.set('Origin', origin);
};

const storedVisitors = async (organizationId: string) =>
  sharedDb().select().from(visitors).where(eq(visitors.organizationId, organizationId));

describe('POST /api/widget/sessions', () => {
  it('SEG-17 never lets a session answer be cached', async () => {
    const seed = await seedPublicWidget(sharedDb());

    const response = await openSession(buildTestApp(), {
      publicKey: seed.publicKey,
      locale: 'en',
    });

    expect(response.status).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('RF-WID-04 creates a visitor and returns its token once, valid for 30 days', async () => {
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp({ clock: () => NOW });

    const response = await openSession(app, { publicKey: seed.publicKey, locale: 'pt' });
    const stored = only(await storedVisitors(seed.organizationId));

    expect(response.status).toBe(201);
    expect(isVisitorToken((response.body as { token: unknown }).token)).toBe(true);
    expect(response.body).toMatchObject({
      visitor: { id: stored.id, locale: 'pt' },
      expiresAt: new Date(NOW.getTime() + VISITOR_TOKEN.ttlMs).toISOString(),
    });
    expect(stored).toMatchObject({
      organizationId: seed.organizationId,
      locale: 'pt',
      firstSeenAt: NOW,
      lastSeenAt: NOW,
      expiresAt: new Date(NOW.getTime() + VISITOR_TOKEN.ttlMs),
      lastOrigin: null,
      name: null,
      email: null,
      consentAt: null,
    });
  });

  it('SEG-04 stores only the SHA-256 of the token', async () => {
    const seed = await seedPublicWidget(sharedDb());

    const response = await openSession(buildTestApp(), {
      publicKey: seed.publicKey,
      locale: 'en',
    });
    const { token } = response.body as { token: string };
    const stored = only(await storedVisitors(seed.organizationId));

    expect(stored.tokenHash).toBe(hashToken(token));
    expect(stored.tokenHash).toHaveLength(64);
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('SEG-04 gives every session its own visitor and token', async () => {
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp();

    const first = await openSession(app, { publicKey: seed.publicKey, locale: 'en' });
    const second = await openSession(app, { publicKey: seed.publicKey, locale: 'en' });

    expect((first.body as { token: string }).token).not.toBe(
      (second.body as { token: string }).token,
    );
    expect(await storedVisitors(seed.organizationId)).toHaveLength(2);
  });

  it('PRIV-03 stores no IP, user agent or other fingerprint for a visitor', async () => {
    const seed = await seedPublicWidget(sharedDb());

    await openSession(buildTestApp(), { publicKey: seed.publicKey, locale: 'en' }).set(
      'X-Forwarded-For',
      forwardedIp,
    );
    const stored = only(await storedVisitors(seed.organizationId));

    expect(Object.keys(getTableColumns(visitors)).sort()).toEqual(
      [
        'consentAt',
        'email',
        'expiresAt',
        'firstSeenAt',
        'id',
        'lastOrigin',
        'lastSeenAt',
        'locale',
        'name',
        'organizationId',
        'tokenHash',
      ].sort(),
    );
    expect(JSON.stringify(stored)).not.toContain(forwardedIp);
    expect(JSON.stringify(stored)).not.toContain('127.0.0.1');
  });

  it('RF-WID-12 stores the page origin only when its host is allowed', async () => {
    const seed = await seedPublicWidget(sharedDb(), {
      widget: { allowedDomains: ['shop.example.com'] },
    });
    const app = buildTestApp();

    await openSession(app, {
      publicKey: seed.publicKey,
      locale: 'en',
      pageOrigin: 'https://shop.example.com',
    });
    await openSession(app, {
      publicKey: seed.publicKey,
      locale: 'en',
      pageOrigin: 'https://evil.example',
    });
    await openSession(app, { publicKey: seed.publicKey, locale: 'en', pageOrigin: 'garbage' });
    const origins = (await storedVisitors(seed.organizationId))
      .map((visitor) => visitor.lastOrigin)
      .sort();

    expect(origins).toEqual(['https://shop.example.com', null, null]);
  });

  it('RN-19 an unknown, malformed or rotated key answers WIDGET_DISABLED', async () => {
    const seed = await seedPublicWidget(sharedDb());
    const rotated = buildPublicKey();
    await sharedDb()
      .update(widgetSettings)
      .set({ publicKey: rotated })
      .where(eq(widgetSettings.organizationId, seed.organizationId));
    const app = buildTestApp();

    const oversized = [101, 500].map((length) => 'x'.repeat(length));

    for (const publicKey of [seed.publicKey, buildPublicKey(), 'pk_live_short', ...oversized]) {
      const response = await openSession(app, { publicKey, locale: 'en' });

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    }
    expect(await storedVisitors(seed.organizationId)).toHaveLength(0);
  });

  it('answers VALIDATION_FAILED for a missing key or an unsupported locale', async () => {
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp();

    for (const body of [{ locale: 'en' }, { publicKey: seed.publicKey, locale: 'fr' }, {}]) {
      const response = await openSession(app, body);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(await storedVisitors(seed.organizationId)).toHaveLength(0);
  });

  it('SEG-05 a session POST from another Origin answers ORIGIN_NOT_ALLOWED', async () => {
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp();

    for (const origin of ['https://customer.example', null]) {
      const response = await openSession(app, { publicKey: seed.publicKey, locale: 'en' }, origin);

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    }
    expect(await storedVisitors(seed.organizationId)).toHaveLength(0);
  });

  it('SEG-16 limits new sessions to 10 per hour per IP', async () => {
    expect(VISITOR_SESSION_RATE_LIMIT).toEqual({ windowMs: 3_600_000, limit: 10 });
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp();
    const body = { publicKey: seed.publicKey, locale: 'en' };

    for (let attempt = 0; attempt < VISITOR_SESSION_RATE_LIMIT.limit; attempt += 1) {
      expect((await openSession(app, body)).status).toBe(201);
    }
    const eleventh = await openSession(app, body);

    expect(eleventh.status).toBe(429);
    expect(eleventh.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(eleventh.headers['retry-after']).toBeDefined();
    expect(await storedVisitors(seed.organizationId)).toHaveLength(10);
  });
});
