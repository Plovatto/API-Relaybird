import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { WIDGET_DEFAULTS } from '../../../src/config/widget.js';
import { widgetSettings } from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount } from '../../helpers/auth.js';
import { only } from '../../helpers/rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

const KEY_PATTERN = /^pk_live_[0-9A-Za-z]{24}$/;

let app: TestApp;

const storedSettings = async (organizationId: string) =>
  only(
    await sharedDb()
      .select()
      .from(widgetSettings)
      .where(eq(widgetSettings.organizationId, organizationId)),
  );

beforeAll(() => {
  app = buildTestApp();
});

describe('widget settings of a new organization', () => {
  it('RF-WID-08 signing up creates the row with the defaults and a well-formed key', async () => {
    const owner = await createAccount(app);

    const stored = await storedSettings(owner.organizationId);
    const response = await request(app)
      .get(`/api/orgs/${owner.organizationId}/widget`)
      .set('Cookie', owner.cookie);

    expect(stored).toMatchObject({
      color: WIDGET_DEFAULTS.color,
      position: WIDGET_DEFAULTS.position,
      launcherLabel: null,
      allowedDomains: [],
      testMode: WIDGET_DEFAULTS.testMode,
      hideBadge: WIDGET_DEFAULTS.hideBadge,
    });
    expect(stored.publicKey).toMatch(KEY_PATTERN);
    expect(response.body).toMatchObject({ publicKey: stored.publicKey });
  });

  it('RF-WID-08 an organization created through POST /api/orgs gets a row too', async () => {
    const owner = await createAccount(app);

    const created = await request(app)
      .post('/api/orgs')
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .send({ name: 'Second Company' });
    const organizationId = (created.body as { id: string }).id;

    expect(created.status).toBe(201);
    expect((await storedSettings(organizationId)).publicKey).toMatch(KEY_PATTERN);
  });

  it('RF-WID-09 every organization gets its own key', async () => {
    const first = await createAccount(app);
    const second = await createAccount(app);

    const keys = [
      (await storedSettings(first.organizationId)).publicKey,
      (await storedSettings(second.organizationId)).publicKey,
    ];

    expect(new Set(keys).size).toBe(2);
  });
});
