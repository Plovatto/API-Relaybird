import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { ASSISTANT_DEFAULTS, PLAYGROUND_RATE_LIMIT } from '../../../src/config/assistant.js';
import { limitsFor } from '../../../src/config/plans.js';
import { platformUsage, type Role } from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { insertKnowledge } from '../../helpers/assistant-knowledge.js';
import { createAccount, signUp, type TestAccount } from '../../helpers/auth.js';

type TestApp = ReturnType<typeof buildTestApp>;

const DELIVERY_CONTENT = 'Delivery takes three business days. Orders ship from our warehouse.';
const DELIVERY_ANSWER = 'Delivery takes three business days. [1]';
const UNRELATED_CONTENT = 'Quarterly revenue grew thanks to the spring marketing campaign.';
const OFF_TOPIC_QUESTION = 'What is the airspeed of an unladen swallow?';
const HANDOFF_QUESTION = 'I want to talk to a person';

let app: TestApp;

const playgroundUrl = (orgId: string) => `/api/orgs/${orgId}/assistant/playground`;

const ask = (account: TestAccount, body: object, orgId = account.organizationId) =>
  request(app)
    .post(playgroundUrl(orgId))
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const delivery = () => ({ question: DELIVERY_CONTENT, locale: 'en' });

const accountWithKnowledge = async () => {
  const owner = await createAccount(app);
  const entry = await insertKnowledge(sharedDb(), owner.organizationId, {
    title: 'Delivery policy',
    content: DELIVERY_CONTENT,
    sourceUrl: 'https://example.com/delivery',
  });
  return { owner, entry };
};

const messages = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: `message ${String(index)}`,
  }));

const embedCallsTotal = async (): Promise<number> =>
  (await sharedDb().select().from(platformUsage)).reduce((sum, row) => sum + row.embedCalls, 0);

beforeAll(() => {
  app = buildTestApp();
});

describe('assistant playground', () => {
  it('RF-AI-12 returns the answer, retrieved chunks with scores, the threshold and timings', async () => {
    const { owner, entry } = await accountWithKnowledge();

    const response = await ask(owner, delivery());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      outcome: 'answered',
      answer: DELIVERY_ANSWER,
      handoff: false,
      standaloneQuestion: DELIVERY_CONTENT,
      threshold: ASSISTANT_DEFAULTS.similarityThreshold,
      model: null,
    });
    const body = response.body as {
      chunks: { score: number }[];
      citations: unknown[];
      timings: Record<string, number>;
    };
    expect(body.chunks).toEqual([
      {
        ordinal: 1,
        chunkId: entry.chunk.id,
        documentId: entry.document.id,
        documentTitle: 'Delivery policy',
        sourceUrl: 'https://example.com/delivery',
        content: DELIVERY_CONTENT,
        score: expect.closeTo(1, 5) as number,
        passedThreshold: true,
      },
    ]);
    expect(body.citations).toEqual([
      expect.objectContaining({ ordinal: 1, chunkId: entry.chunk.id, title: 'Delivery policy' }),
    ]);
    expect(Object.keys(body.timings).sort()).toEqual([
      'generationMs',
      'rewriteMs',
      'searchMs',
      'totalMs',
    ]);
    expect(body.timings['totalMs']).toBeGreaterThanOrEqual(0);
  });

  it('RF-AI-12 lists chunks below the threshold with passedThreshold false', async () => {
    const { owner } = await accountWithKnowledge();
    await insertKnowledge(sharedDb(), owner.organizationId, {
      title: 'Marketing report',
      content: UNRELATED_CONTENT,
    });

    const response = await ask(owner, delivery());

    expect(response.status).toBe(200);
    const body = response.body as {
      outcome: string;
      threshold: number;
      chunks: { documentTitle: string; ordinal: number; score: number; passedThreshold: boolean }[];
    };
    expect(body.outcome).toBe('answered');
    expect(body.chunks.map((chunk) => [chunk.documentTitle, chunk.ordinal])).toEqual([
      ['Delivery policy', 1],
      ['Marketing report', 2],
    ]);
    expect(body.chunks.map((chunk) => chunk.passedThreshold)).toEqual([true, false]);
    expect(body.chunks[1]?.score).toBeLessThan(body.threshold);
  });

  it('RF-AI-12 playground answers count toward the monthly quota', async () => {
    const { owner } = await accountWithKnowledge();

    const first = await ask(owner, delivery());
    const second = await ask(owner, delivery());

    const limit = limitsFor('free').aiRepliesPerMonth;
    expect(first.body).toMatchObject({ outcome: 'answered', quota: { used: 1, limit } });
    expect(second.body).toMatchObject({ outcome: 'answered', quota: { used: 2, limit } });
  });

  it('SEG-11 playground questions count toward the platform embed counter', async () => {
    const { owner } = await accountWithKnowledge();
    const before = await embedCallsTotal();

    await ask(owner, delivery());

    expect(await embedCallsTotal()).toBe(before + 1);
  });

  it('RF-AI-12 a question without a matching chunk does not count toward the quota', async () => {
    const { owner } = await accountWithKnowledge();

    const response = await ask(owner, { question: OFF_TOPIC_QUESTION, locale: 'en' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      outcome: 'no_match',
      answer: ASSISTANT_DEFAULTS.fallback.en,
      handoff: true,
      citations: [],
      quota: { used: 0, limit: limitsFor('free').aiRepliesPerMonth },
    });
    const chunks = (response.body as { chunks: { passedThreshold: boolean }[] }).chunks;
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((chunk) => !chunk.passedThreshold)).toBe(true);
  });

  it('RF-AI-12 answers in the requested locale', async () => {
    const { owner } = await accountWithKnowledge();

    const response = await ask(owner, { question: OFF_TOPIC_QUESTION, locale: 'pt' });

    expect(response.body).toMatchObject({
      outcome: 'no_match',
      answer: ASSISTANT_DEFAULTS.fallback.pt,
    });
  });

  it.each([
    ['a question over 1,000 characters', { question: 'a'.repeat(1001), locale: 'en' }, 'question'],
    ['an empty question', { question: '   ', locale: 'en' }, 'question'],
    ['an unknown locale', { question: 'Hello?', locale: 'fr' }, 'locale'],
    [
      'a history over 6 items',
      { question: 'Hello?', locale: 'en', history: messages(7) },
      'history',
    ],
    [
      'a history message over 4,000 characters',
      { question: 'Hello?', locale: 'en', history: [{ role: 'user', content: 'a'.repeat(4001) }] },
      'history.0.content',
    ],
    [
      'a history role other than user or assistant',
      { question: 'Hello?', locale: 'en', history: [{ role: 'system', content: 'Hi' }] },
      'history.0.role',
    ],
  ])('RF-AI-12 rejects %s with VALIDATION_FAILED', async (_label, body, field) => {
    const owner = await createAccount(app);

    const response = await ask(owner, body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    const fields = (response.body as { details: { fields: object } }).details.fields;
    expect(Object.keys(fields)).toContain(field);
  });

  it('RF-AI-12 accepts a history of 6 items and a question of 1,000 characters', async () => {
    const owner = await createAccount(app);

    const response = await ask(owner, {
      question: HANDOFF_QUESTION.padEnd(1000, '?'),
      locale: 'en',
      history: messages(6),
    });

    expect(response.status).toBe(200);
  });

  it.each<Role>(['owner', 'admin', 'agent'])(
    'SEG-02 the %s can use the playground',
    async (role) => {
      const { owner } = await accountWithKnowledge();
      const member =
        role === 'owner' ? owner : await createAccount(app, owner.organizationId, role);

      const response = await ask(member, delivery());

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ outcome: 'answered' });
    },
  );

  it('RN-01 another organization answers NOT_FOUND', async () => {
    const { owner } = await accountWithKnowledge();
    const outsider = await createAccount(app);

    const response = await ask(outsider, delivery(), owner.organizationId);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('RN-01 never retrieves chunks of another organization', async () => {
    const { owner } = await accountWithKnowledge();
    const other = await createAccount(app);

    const response = await ask(other, delivery());

    expect(owner.organizationId).not.toBe(other.organizationId);
    expect(response.body).toMatchObject({ outcome: 'no_match', chunks: [] });
  });

  it('SEG-16 the 11th playground request in a minute answers RATE_LIMITED', async () => {
    const owner = await createAccount(app);
    const other = await createAccount(app);
    const handoff = { question: HANDOFF_QUESTION, locale: 'en' };

    for (let sent = 0; sent < PLAYGROUND_RATE_LIMIT.limit; sent += 1) {
      expect((await ask(owner, handoff)).status).toBe(200);
    }
    const limited = await ask(owner, handoff);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await ask(other, handoff)).status).toBe(200);
  });

  it('SEG-05 rejects a playground request without Origin', async () => {
    const owner = await createAccount(app);

    const response = await request(app)
      .post(playgroundUrl(owner.organizationId))
      .set('Cookie', owner.cookie)
      .send(delivery());

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('RF-AI-12 answers UNAUTHENTICATED without a session', async () => {
    const created = await signUp(app);

    const response = await request(app)
      .post(playgroundUrl(created.body.organization.id))
      .set('Origin', webOrigin)
      .send(delivery());

    expect(response.status).toBe(401);
  });

  it('RF-AI-12 documents the playground request and response in the OpenAPI document', async () => {
    const response = await request(app).get('/docs/openapi.json');

    const document = response.body as {
      paths: Record<string, { post?: { responses: Record<string, unknown> } }>;
    };
    const operation = document.paths['/api/orgs/{orgId}/assistant/playground']?.post;
    expect(Object.keys(operation?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '403', '404', '429']),
    );
    const schemas = (response.body as { components: { schemas: Record<string, unknown> } })
      .components.schemas;
    expect(schemas).toHaveProperty('AssistantPlaygroundBody');
    expect(schemas).toHaveProperty('AssistantPlaygroundResponse');
  });
});
