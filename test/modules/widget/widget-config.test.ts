import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_DEFAULTS } from '../../../src/config/assistant.js';
import { WIDGET_CONFIG_RATE_LIMIT } from '../../../src/config/widget.js';
import { organizations, widgetSettings } from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { buildPublicKey, seedPublicWidget } from '../../helpers/widget-public-rows.js';

const customerOrigin = 'https://customer.example';
const configPath = (publicKey: string) => `/api/widget/${publicKey}/config`;

describe('GET /api/widget/:publicKey/config', () => {
  it('RF-WID-10 returns the public configuration and the organization default locale', async () => {
    const seed = await seedPublicWidget(sharedDb(), {
      organization: { name: 'Fernwood', defaultLocale: 'pt' },
      widget: {
        color: '#112233',
        position: 'left',
        launcherLabel: 'Help',
        allowedDomains: ['shop.example.com'],
        testMode: true,
      },
      assistant: {
        name: 'Fern',
        welcome: { pt: 'Oi!', en: 'Hi!' },
        handoffEnabled: false,
      },
    });

    const response = await request(buildTestApp()).get(configPath(seed.publicKey));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      organizationName: 'Fernwood',
      assistantName: 'Fern',
      color: '#112233',
      position: 'left',
      launcherLabel: 'Help',
      welcome: { pt: 'Oi!', en: 'Hi!' },
      defaultLocale: 'pt',
      allowedDomains: ['shop.example.com'],
      testMode: true,
      showBadge: true,
      handoffEnabled: false,
    });
  });

  it('SEG-17 exposes neither the key nor any identifier and never another organization', async () => {
    const mine = await seedPublicWidget(sharedDb(), { organization: { name: 'Mine' } });
    const other = await seedPublicWidget(sharedDb(), { organization: { name: 'Other' } });

    const response = await request(buildTestApp()).get(configPath(mine.publicKey));
    const body = JSON.stringify(response.body);

    expect(response.body).toMatchObject({ organizationName: 'Mine' });
    for (const secret of [
      mine.publicKey,
      mine.organizationId,
      other.publicKey,
      other.organizationId,
    ]) {
      expect(body).not.toContain(secret);
    }
  });

  it('falls back to the assistant defaults when the organization never saved its assistant', async () => {
    const seed = await seedPublicWidget(sharedDb(), { organization: { defaultLocale: 'en' } });

    const response = await request(buildTestApp()).get(configPath(seed.publicKey));

    expect(response.body).toMatchObject({
      assistantName: ASSISTANT_DEFAULTS.names.en,
      welcome: ASSISTANT_DEFAULTS.welcome,
      handoffEnabled: ASSISTANT_DEFAULTS.handoffEnabled,
    });
  });

  it.each([
    { plan: 'free', hideBadge: true, showBadge: true },
    { plan: 'free', hideBadge: false, showBadge: true },
    { plan: 'pro', hideBadge: true, showBadge: false },
    { plan: 'pro', hideBadge: false, showBadge: true },
  ] as const)(
    'RN-23 plan $plan with hideBadge $hideBadge shows the badge: $showBadge',
    async ({ plan, hideBadge, showBadge }) => {
      const seed = await seedPublicWidget(sharedDb(), {
        organization: { plan },
        widget: { hideBadge },
      });

      const response = await request(buildTestApp()).get(configPath(seed.publicKey));

      expect(response.body).toMatchObject({ showBadge });
    },
  );

  it('RN-19 an unknown or malformed key answers WIDGET_DISABLED', async () => {
    const app = buildTestApp();

    const oversized = [100, 101, 500].map((length) => 'x'.repeat(length));

    for (const key of [buildPublicKey(), 'pk_live_short', 'not-a-key', ...oversized]) {
      const response = await request(app).get(configPath(key));

      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    }
  });

  it('RN-19 a rotated key answers WIDGET_DISABLED from that moment', async () => {
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp();
    const rotated = buildPublicKey();

    await sharedDb()
      .update(widgetSettings)
      .set({ publicKey: rotated })
      .where(eq(widgetSettings.organizationId, seed.organizationId));

    const oldKey = await request(app).get(configPath(seed.publicKey));
    const newKey = await request(app).get(configPath(rotated));

    expect(oldKey.status).toBe(404);
    expect(oldKey.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    expect(newKey.status).toBe(200);
  });

  it('RN-19 a deleted organization answers WIDGET_DISABLED', async () => {
    const seed = await seedPublicWidget(sharedDb());
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: new Date() })
      .where(eq(organizations.id, seed.organizationId));

    const response = await request(buildTestApp()).get(configPath(seed.publicKey));

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'WIDGET_DISABLED' });
  });

  it('localizes WIDGET_DISABLED from Accept-Language', async () => {
    const response = await request(buildTestApp())
      .get(configPath(buildPublicKey()))
      .set('Accept-Language', 'pt-BR');

    expect(response.body).toMatchObject({ message: 'O widget de chat não está disponível.' });
  });

  it('SEG-17 answers any origin with a wildcard, no credentials and no caching', async () => {
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp();

    for (const origin of [customerOrigin, webOrigin, undefined]) {
      const call = request(app).get(configPath(seed.publicKey));
      const response = await (origin === undefined ? call : call.set('Origin', origin));

      expect(response.status).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe('*');
      expect(response.headers['access-control-allow-credentials']).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('SEG-17 keeps the wildcard and no-store on a WIDGET_DISABLED answer', async () => {
    const response = await request(buildTestApp())
      .get(configPath(buildPublicKey()))
      .set('Origin', customerOrigin);

    expect(response.status).toBe(404);
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('SEG-17 answers the preflight of any origin without credentials', async () => {
    const app = buildTestApp();

    for (const origin of [customerOrigin, webOrigin]) {
      const response = await request(app)
        .options(configPath(buildPublicKey()))
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'GET');

      expect(response.status).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe('*');
      expect(response.headers['access-control-allow-credentials']).toBeUndefined();
      expect(response.headers['access-control-allow-methods']).toBe('GET');
    }
  });

  it('SEG-05 keeps the credentialed policy of the web origin on every other route', async () => {
    const app = buildTestApp();

    const web = await request(app)
      .options('/api/widget/sessions')
      .set('Origin', webOrigin)
      .set('Access-Control-Request-Method', 'POST');
    const customer = await request(app)
      .options('/api/widget/sessions')
      .set('Origin', customerOrigin)
      .set('Access-Control-Request-Method', 'POST');

    expect(web.headers['access-control-allow-origin']).toBe(webOrigin);
    expect(web.headers['access-control-allow-credentials']).toBe('true');
    expect(customer.headers['access-control-allow-origin']).toBeUndefined();
    expect(customer.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('SEG-17 limits the config to 120 requests per minute per IP', async () => {
    expect(WIDGET_CONFIG_RATE_LIMIT).toEqual({ windowMs: 60_000, limit: 120 });
    const seed = await seedPublicWidget(sharedDb());
    const app = buildTestApp({ widgetConfigRateLimit: { windowMs: 60_000, limit: 2 } });

    const first = await request(app).get(configPath(seed.publicKey));
    const second = await request(app).get(configPath(seed.publicKey));
    const third = await request(app).get(configPath(seed.publicKey)).set('Origin', customerOrigin);

    expect([first.status, second.status]).toEqual([200, 200]);
    expect(third.status).toBe(429);
    expect(third.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(third.headers['access-control-allow-origin']).toBe('*');
    expect(third.headers['retry-after']).toBeDefined();
  });

  it('SEG-16 the config limit is counted per public key and IP', async () => {
    const keyA = await seedPublicWidget(sharedDb());
    const keyB = await seedPublicWidget(sharedDb());
    const app = buildTestApp({ widgetConfigRateLimit: WIDGET_CONFIG_RATE_LIMIT });

    for (let attempt = 0; attempt < WIDGET_CONFIG_RATE_LIMIT.limit; attempt += 1) {
      const response = await request(app).get(configPath(keyA.publicKey));
      expect(response.status).toBe(200);
    }
    const other = await request(app).get(configPath(keyB.publicKey));
    const unknown = await request(app).get(configPath(buildPublicKey()));
    const overflow = await request(app).get(configPath(keyA.publicKey));

    expect(other.status).toBe(200);
    expect(unknown.status).toBe(404);
    expect(overflow.status).toBe(429);
    expect(overflow.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(overflow.headers['retry-after']).toBeDefined();
  });
});
