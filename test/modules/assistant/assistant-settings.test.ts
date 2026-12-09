import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { ASSISTANT_DEFAULTS } from '../../../src/config/assistant.js';
import {
  auditEvents,
  kbVersions,
  organizations,
  type Role,
} from '../../../src/database/schema/index.js';
import { getAssistantSettings } from '../../../src/modules/assistant/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';

type TestApp = ReturnType<typeof buildTestApp>;

const validBody = () => ({
  name: 'Fern',
  tone: 'formal',
  welcome: { pt: 'Bem-vindo!', en: 'Welcome!' },
  fallback: { pt: 'Não sei responder.', en: 'I cannot answer that.' },
  similarityThreshold: 0.7,
  handoffEnabled: false,
  extraInstructions: 'Never mention prices.',
});

let app: TestApp;

const assistantUrl = (orgId: string) => `/api/orgs/${orgId}/assistant`;

const read = (account: TestAccount, orgId = account.organizationId) =>
  request(app).get(assistantUrl(orgId)).set('Cookie', account.cookie);

const save = (account: TestAccount, body: object, orgId = account.organizationId) =>
  request(app)
    .put(assistantUrl(orgId))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const memberWithRole = async (organizationId: string, role: Role) =>
  createAccount(app, organizationId, role);

const kbVersionOf = async (organizationId: string): Promise<number | undefined> => {
  const [row] = await sharedDb()
    .select()
    .from(kbVersions)
    .where(eq(kbVersions.organizationId, organizationId));
  return row?.version;
};

const updateEventsOf = (organizationId: string) =>
  sharedDb()
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.type, 'assistant.updated'),
      ),
    );

beforeAll(() => {
  app = buildTestApp();
});

describe('assistant settings', () => {
  it('RF-AI-01 an organization without settings gets the defaults', async () => {
    const owner = await createAccount(app);
    await sharedDb()
      .update(organizations)
      .set({ defaultLocale: 'pt' })
      .where(eq(organizations.id, owner.organizationId));

    const response = await read(owner);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      name: ASSISTANT_DEFAULTS.names.pt,
      tone: ASSISTANT_DEFAULTS.tone,
      welcome: ASSISTANT_DEFAULTS.welcome,
      fallback: ASSISTANT_DEFAULTS.fallback,
      similarityThreshold: ASSISTANT_DEFAULTS.similarityThreshold,
      handoffEnabled: ASSISTANT_DEFAULTS.handoffEnabled,
      extraInstructions: ASSISTANT_DEFAULTS.extraInstructions,
    });
  });

  it('RF-AI-01 the default name follows the organization default locale', async () => {
    const owner = await createAccount(app);
    await sharedDb()
      .update(organizations)
      .set({ defaultLocale: 'en' })
      .where(eq(organizations.id, owner.organizationId));

    const response = await read(owner);

    expect(response.body).toMatchObject({ name: ASSISTANT_DEFAULTS.names.en });
  });

  it('RF-AI-01 saves every field and returns it', async () => {
    const owner = await createAccount(app);

    const saved = await save(owner, validBody());
    const reread = await read(owner);

    expect(saved.status).toBe(200);
    expect(saved.body).toEqual(validBody());
    expect(reread.body).toEqual(validBody());
  });

  it('RF-AI-01 the engine reads the saved settings through getAssistantSettings', async () => {
    const owner = await createAccount(app);
    await save(owner, validBody());

    expect(await getAssistantSettings(sharedDb(), owner.organizationId)).toEqual(validBody());
  });

  it('RF-AI-01 saving twice keeps one row and the latest values', async () => {
    const owner = await createAccount(app);
    await save(owner, validBody());

    await save(owner, { ...validBody(), name: 'Second', similarityThreshold: 0.55 });

    const reread = await read(owner);
    expect(reread.body).toMatchObject({ name: 'Second', similarityThreshold: 0.55 });
  });

  it('RF-AI-01 an admin reads and saves the settings', async () => {
    const owner = await createAccount(app);
    const admin = await memberWithRole(owner.organizationId, 'admin');

    expect((await read(admin)).status).toBe(200);
    expect((await save(admin, validBody())).status).toBe(200);
  });

  it.each([
    ['name of 0 characters', { name: '' }, 'name'],
    ['name of 41 characters', { name: 'a'.repeat(41) }, 'name'],
    ['unknown tone', { tone: 'sarcastic' }, 'tone'],
    ['welcome over 300 characters', { welcome: { pt: 'a'.repeat(301), en: 'ok' } }, 'welcome.pt'],
    [
      'fallback over 300 characters',
      { fallback: { pt: 'ok', en: 'a'.repeat(301) } },
      'fallback.en',
    ],
    ['threshold 0.49', { similarityThreshold: 0.49 }, 'similarityThreshold'],
    ['threshold 0.91', { similarityThreshold: 0.91 }, 'similarityThreshold'],
    ['threshold 0.655', { similarityThreshold: 0.655 }, 'similarityThreshold'],
    [
      'extra instructions of 501 characters',
      { extraInstructions: 'a'.repeat(501) },
      'extraInstructions',
    ],
  ])('RF-AI-01 rejects %s with VALIDATION_FAILED', async (_label, change, field) => {
    const owner = await createAccount(app);

    const response = await save(owner, { ...validBody(), ...change });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((response.body as { details: { fields: object } }).details.fields).toHaveProperty(field);
  });

  it.each([
    ['name of 40 characters', { name: 'a'.repeat(40) }],
    ['threshold 0.50', { similarityThreshold: 0.5 }],
    ['threshold 0.90', { similarityThreshold: 0.9 }],
    ['threshold 0.57', { similarityThreshold: 0.57 }],
    ['extra instructions of 500 characters', { extraInstructions: 'a'.repeat(500) }],
    ['welcome of 300 characters', { welcome: { pt: 'a'.repeat(300), en: 'b'.repeat(300) } }],
  ])('RF-AI-01 accepts %s', async (_label, change) => {
    const owner = await createAccount(app);

    const response = await save(owner, { ...validBody(), ...change });

    expect(response.status).toBe(200);
  });

  it('RF-AI-01 rejects a body with a missing field', async () => {
    const owner = await createAccount(app);
    const withoutTone: Record<string, unknown> = { ...validBody() };
    delete withoutTone['tone'];

    const response = await save(owner, withoutTone);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('RF-AI-11 saving settings bumps the knowledge base version', async () => {
    const owner = await createAccount(app);
    const before = await kbVersionOf(owner.organizationId);

    await save(owner, validBody());
    const afterFirst = await kbVersionOf(owner.organizationId);
    await save(owner, { ...validBody(), tone: 'friendly' });
    const afterSecond = await kbVersionOf(owner.organizationId);

    expect(before).toBeUndefined();
    expect(afterFirst).toBe(1);
    expect(afterSecond).toBe(2);
  });

  it('RF-AI-11 saving identical settings does not bump the version again', async () => {
    const owner = await createAccount(app);
    await save(owner, validBody());

    await save(owner, validBody());

    expect(await kbVersionOf(owner.organizationId)).toBe(1);
    expect(await updateEventsOf(owner.organizationId)).toHaveLength(1);
  });

  it('SEG-09 the audit event lists the changed field names without values', async () => {
    const owner = await createAccount(app);
    await save(owner, validBody());

    await save(owner, { ...validBody(), name: 'Renamed', handoffEnabled: true });

    const events = await updateEventsOf(owner.organizationId);
    const latest = events.at(-1);
    expect(events).toHaveLength(2);
    expect(latest?.metadata).toEqual({ changed: ['name', 'handoffEnabled'] });
    expect(latest?.actorUserId).toBe(owner.userId);
    expect(JSON.stringify(latest?.metadata)).not.toContain('Renamed');
  });

  it('SEG-02 an agent gets FORBIDDEN on GET and PUT', async () => {
    const owner = await createAccount(app);
    const agent = await memberWithRole(owner.organizationId, 'agent');

    const getResponse = await read(agent);
    const putResponse = await save(agent, validBody());

    expect(getResponse.status).toBe(403);
    expect(getResponse.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(putResponse.status).toBe(403);
    expect(putResponse.body).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('RN-01 another organization answers NOT_FOUND', async () => {
    const owner = await createAccount(app);
    const outsider = await createAccount(app);

    const getResponse = await read(outsider, owner.organizationId);
    const putResponse = await save(outsider, validBody(), owner.organizationId);

    expect(getResponse.status).toBe(404);
    expect(getResponse.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(putResponse.status).toBe(404);
    expect(putResponse.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(await kbVersionOf(owner.organizationId)).toBeUndefined();
  });

  it('RF-AI-01 answers UNAUTHENTICATED without a session', async () => {
    const owner = await createAccount(app);

    const getResponse = await request(app).get(assistantUrl(owner.organizationId));
    const putResponse = await request(app)
      .put(assistantUrl(owner.organizationId))
      .set('Origin', webOrigin)
      .send(validBody());

    expect(getResponse.status).toBe(401);
    expect(putResponse.status).toBe(401);
  });

  it('SEG-05 rejects a PUT without Origin', async () => {
    const owner = await createAccount(app);

    const response = await request(app)
      .put(assistantUrl(owner.organizationId))
      .set('Cookie', owner.cookie)
      .send(validBody());

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    expect(await kbVersionOf(owner.organizationId)).toBeUndefined();
  });
});
