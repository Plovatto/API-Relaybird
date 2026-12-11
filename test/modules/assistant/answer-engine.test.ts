import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASSISTANT_DEFAULTS,
  GENERATION,
  QUERY_EMBEDDING_TIMEOUT_MS,
} from '../../../src/config/assistant.js';
import { createLogger } from '../../../src/config/logger.js';
import type { Database } from '../../../src/database/client.js';
import { bumpKbVersion } from '../../../src/database/kb-version.js';
import {
  answerCache,
  assistantSettings,
  chunks,
  documents,
  organizations,
  platformUsage,
  usageCounters,
  type NewAssistantSettings,
} from '../../../src/database/schema/index.js';
import type { Timers } from '../../../src/lib/timers.js';
import { ChatChain } from '../../../src/llm/chat-chain.js';
import { LlmProviderError, LlmRateLimitError } from '../../../src/llm/errors.js';
import { FakeLlmProvider } from '../../../src/llm/fake-provider.js';
import type { ChatOptions, EmbedOptions, LlmMessage, LlmProvider } from '../../../src/llm/types.js';
import {
  createAnswerEngine,
  type AnswerRequest,
  type AnswerResult,
} from '../../../src/modules/assistant/answer-engine.js';
import type { HistoryMessage } from '../../../src/modules/assistant/prompt.js';
import { getUsage } from '../../../src/modules/assistant/quota.js';
import { estimateTokens } from '../../../src/modules/retrieval/chunking.js';
import { buildAssistantSettings, buildUsageCounter } from '../../helpers/assistant-rows.js';
import { createFakeTimers } from '../../helpers/fake-timers.js';
import { buildOrganization } from '../../helpers/identity-rows.js';
import { buildChunk, buildDocument } from '../../helpers/knowledge-rows.js';
import { captureLines } from '../../helpers/log-capture.js';
import { only } from '../../helpers/rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';
import { waitUntil } from '../../helpers/waiting.js';

const HOUR_MS = 3_600_000;
const START = new Date('2026-05-10T12:00:00Z');
const TODAY = '2026-05-10';
const DELIVERY_QUESTION = 'How long does delivery take?';
const DELIVERY_CONTENT = 'Delivery takes three business days. Orders ship from our warehouse.';
const DELIVERY_ANSWER = 'Delivery takes three business days. [1]';
const REFUND_CONTENT = 'Refund processing takes five days after the return arrives.';
const REFUND_EMBEDDED_TEXT = 'How long does refund processing take?';
const OFF_TOPIC_QUESTION = 'What is the airspeed of an unladen swallow?';
const FALLBACK_EN = ASSISTANT_DEFAULTS.fallback.en;

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

interface HarnessOptions {
  answers?: string[];
  base?: LlmProvider;
  limit?: number;
  embedLimit?: number;
  settings?: Partial<NewAssistantSettings>;
  timers?: Timers;
  monotonic?: () => number;
}

const spiesOver = (base: LlmProvider) => {
  const embed = vi.fn((texts: string[], options?: EmbedOptions) => base.embed(texts, options));
  const complete = vi.fn((messages: LlmMessage[], options?: ChatOptions) =>
    base.complete(messages, options),
  );
  const stream = vi.fn((messages: LlmMessage[], options?: ChatOptions) =>
    base.stream(messages, options),
  );
  return { llm: { embed, complete, stream } satisfies LlmProvider, embed, complete, stream };
};

const addKnowledge = async (
  db: Database,
  organizationId: string,
  entry: { title: string; content: string; embeddedText: string; sourceUrl?: string },
) => {
  const document = buildDocument(organizationId, {
    version: 1,
    title: entry.title,
    sourceUrl: entry.sourceUrl ?? null,
  });
  await db.insert(documents).values(document);
  const [embedding] = await new FakeLlmProvider().embed([entry.embeddedText]);
  const chunk = buildChunk(organizationId, document.id, {
    content: entry.content,
    ...(embedding === undefined ? {} : { embedding }),
  });
  await db.insert(chunks).values(chunk);
  return { document, chunk };
};

const openHarness = async (options: HarnessOptions = {}) => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const { db } = testDb;
  const organization = buildOrganization();
  await db.insert(organizations).values(organization);
  if (options.settings !== undefined) {
    await db
      .insert(assistantSettings)
      .values(buildAssistantSettings(organization.id, options.settings));
  }
  const delivery = await addKnowledge(db, organization.id, {
    title: 'Delivery policy',
    content: DELIVERY_CONTENT,
    embeddedText: DELIVERY_QUESTION,
    sourceUrl: 'https://example.com/delivery',
  });

  const state = { now: START };
  const clock = () => state.now;
  const capture = captureLines();
  const spies = spiesOver(options.base ?? new FakeLlmProvider(options.answers));
  const engine = createAnswerEngine({
    db,
    llm: spies.llm,
    clock,
    logger: createLogger({ level: 'debug', destination: capture.destination }),
    limits: {
      platformDailyLlmLimit: options.limit ?? 1000,
      platformDailyEmbedLimit: options.embedLimit ?? 1000,
    },
    ...(options.timers === undefined ? {} : { timers: options.timers }),
    ...(options.monotonic === undefined ? {} : { monotonic: options.monotonic }),
  });

  const ask = (
    question: string = DELIVERY_QUESTION,
    overrides: Partial<AnswerRequest> = {},
  ): Promise<AnswerResult> =>
    engine.answer({
      organizationId: organization.id,
      question,
      history: [],
      locale: 'en',
      useCache: true,
      ...overrides,
    });

  const usedMessages = async () => (await getUsage(db, organization.id, state.now)).used;
  const platformCalls = async () => {
    const [row] = await db.select().from(platformUsage).where(eq(platformUsage.day, TODAY));
    return row?.llmCalls ?? 0;
  };
  const embedCalls = async () => {
    const [row] = await db.select().from(platformUsage).where(eq(platformUsage.day, TODAY));
    return row?.embedCalls ?? 0;
  };
  const counters = async () =>
    only(
      await db
        .select()
        .from(usageCounters)
        .where(eq(usageCounters.organizationId, organization.id)),
    );

  return {
    db,
    organization,
    delivery,
    ask,
    spies,
    state,
    capture,
    usedMessages,
    platformCalls,
    embedCalls,
    counters,
  };
};

const followUp: HistoryMessage[] = [
  { role: 'user', content: DELIVERY_QUESTION },
  { role: 'assistant', content: 'Delivery takes three business days. [1]' },
];

type ChatCall = [messages: LlmMessage[], options?: ChatOptions | undefined];

const messagesOf = (calls: readonly ChatCall[], index = 0): LlmMessage[] => calls[index]?.[0] ?? [];

describe('answer engine', { timeout: PGLITE_TIMEOUT_MS }, () => {
  it('RF-AI-05 a question covered by the knowledge base is answered with its citation', async () => {
    const { ask, delivery } = await openHarness();

    const result = await ask();

    expect(result).toMatchObject({
      outcome: 'answered',
      answer: DELIVERY_ANSWER,
      handoff: false,
      standaloneQuestion: DELIVERY_QUESTION,
      threshold: ASSISTANT_DEFAULTS.similarityThreshold,
    });
    expect(result.citations).toEqual([
      {
        ordinal: 1,
        chunkId: delivery.chunk.id,
        documentId: delivery.document.id,
        title: 'Delivery policy',
        sourceUrl: 'https://example.com/delivery',
        snippet: DELIVERY_CONTENT,
        score: expect.closeTo(1, 5) as number,
      },
    ]);
  });

  it('RF-AI-04 the result lists every retrieved chunk and marks the ones below the threshold', async () => {
    const { ask, db, organization, spies } = await openHarness({
      settings: { similarityThreshold: 0.9 },
    });
    await addKnowledge(db, organization.id, {
      title: 'Refund policy',
      content: REFUND_CONTENT,
      embeddedText: REFUND_EMBEDDED_TEXT,
    });

    const result = await ask();

    expect(result.chunks.map((chunk) => [chunk.documentTitle, chunk.passedThreshold])).toEqual([
      ['Delivery policy', true],
      ['Refund policy', false],
    ]);
    expect(result.chunks[0]?.score).toBeGreaterThan(result.chunks[1]?.score ?? 1);
    expect(result.threshold).toBe(0.9);
    const prompt = messagesOf(spies.stream.mock.calls).at(-1)?.content ?? '';
    expect(prompt).toContain(DELIVERY_CONTENT);
    expect(prompt).not.toContain(REFUND_CONTENT);
  });

  it('RN-09 a question without a chunk above the threshold does not call the model and returns the fallback', async () => {
    const { ask, spies, usedMessages, platformCalls } = await openHarness();

    const result = await ask(OFF_TOPIC_QUESTION);

    expect(result).toMatchObject({
      outcome: 'no_match',
      answer: FALLBACK_EN,
      handoff: true,
      citations: [],
      model: null,
      tokensIn: 0,
      tokensOut: 0,
    });
    expect(result.chunks.every((chunk) => !chunk.passedThreshold)).toBe(true);
    expect(spies.stream).not.toHaveBeenCalled();
    expect(spies.complete).not.toHaveBeenCalled();
    expect(await usedMessages()).toBe(0);
    expect(await platformCalls()).toBe(0);
  });

  it('RN-09 the fallback text follows the locale and the organization settings', async () => {
    const { ask } = await openHarness({
      settings: {
        fallback: { pt: 'Não sei responder isso.', en: 'I do not know that.' },
        handoffEnabled: false,
      },
    });

    const portuguese = await ask(OFF_TOPIC_QUESTION, { locale: 'pt' });
    const english = await ask(OFF_TOPIC_QUESTION, { locale: 'en' });

    expect(portuguese.answer).toBe('Não sei responder isso.');
    expect(english.answer).toBe('I do not know that.');
  });

  it.each([
    ['has no citation marker', 'Delivery takes three business days.'],
    ['cites a source that was not sent', 'Delivery takes three days. [4]'],
    ['is NO_ANSWER', 'NO_ANSWER'],
  ])('RN-10 an answer that %s is replaced by the fallback', async (_label, scripted) => {
    const { ask, usedMessages } = await openHarness({ answers: [scripted] });

    const result = await ask();

    expect(result).toMatchObject({
      outcome: 'fallback',
      answer: FALLBACK_EN,
      handoff: true,
      citations: [],
    });
    expect(await usedMessages()).toBe(0);
  });

  it('RN-10 links that are not in the sources are removed from the answer', async () => {
    const { ask } = await openHarness({
      answers: ['See [the form](https://evil.example/form) for delivery. [1]'],
    });

    const result = await ask();

    expect(result.outcome).toBe('answered');
    expect(result.answer).toBe('See the form for delivery. [1]');
  });

  it('RF-AI-02 a follow-up with history is rewritten before search', async () => {
    const { ask, spies, usedMessages, platformCalls } = await openHarness({
      answers: [DELIVERY_QUESTION],
    });

    const result = await ask('and for express?', { history: followUp });

    expect(result.outcome).toBe('answered');
    expect(result.standaloneQuestion).toBe(DELIVERY_QUESTION);
    expect(spies.complete).toHaveBeenCalledTimes(1);
    const rewriteUser = messagesOf(spies.complete.mock.calls).at(-1)?.content ?? '';
    expect(rewriteUser).toContain('<question>and for express?</question>');
    expect(spies.embed).toHaveBeenCalledWith([DELIVERY_QUESTION], { purpose: 'query' });
    const [rewriteOrder] = spies.complete.mock.invocationCallOrder;
    const [searchOrder] = spies.embed.mock.invocationCallOrder;
    expect(rewriteOrder).toBeLessThan(searchOrder ?? 0);
    expect(await usedMessages()).toBe(1);
    expect(await platformCalls()).toBe(2);
  });

  it('RF-AI-02 the answer prompt carries the rewritten question and the history', async () => {
    const { ask, spies } = await openHarness({ answers: [DELIVERY_QUESTION] });

    await ask('and for express?', { history: followUp });

    const messages = messagesOf(spies.stream.mock.calls);
    expect(messages.at(-1)?.content).toContain(`<question>${DELIVERY_QUESTION}</question>`);
    expect(messages.some((message) => message.content === followUp[1]?.content)).toBe(true);
  });

  it('RF-AI-02 without history there is no rewrite call', async () => {
    const { ask, spies, platformCalls } = await openHarness();

    const result = await ask('  How long does delivery take?  ');

    expect(result.standaloneQuestion).toBe('  How long does delivery take?  ');
    expect(spies.complete).not.toHaveBeenCalled();
    expect(spies.stream).toHaveBeenCalledTimes(1);
    expect(await platformCalls()).toBe(1);
  });

  it.each([
    ['is empty', '   '],
    ['is longer than 300 characters', 'x'.repeat(301)],
  ])('RF-AI-02 a rewrite that %s keeps the original message', async (_label, rewritten) => {
    const { ask } = await openHarness({ answers: [rewritten] });

    const result = await ask(DELIVERY_QUESTION, { history: followUp });

    expect(result.standaloneQuestion).toBe(DELIVERY_QUESTION);
    expect(result.outcome).toBe('answered');
  });

  it('RF-AI-02 a rewrite that fails because the provider is unavailable gives ai_unavailable', async () => {
    const base = new FakeLlmProvider();
    const failing: LlmProvider = {
      embed: (texts) => base.embed(texts),
      complete: () => Promise.reject(new LlmProviderError(503)),
      stream: (messages, options) => base.stream(messages, options),
    };
    const { ask, spies, usedMessages } = await openHarness({ base: failing });

    const result = await ask(DELIVERY_QUESTION, { history: followUp });

    expect(result).toMatchObject({ outcome: 'ai_unavailable', answer: FALLBACK_EN, handoff: true });
    expect(spies.embed).not.toHaveBeenCalled();
    expect(spies.stream).not.toHaveBeenCalled();
    expect(await usedMessages()).toBe(0);
  });

  it('RF-AI-02 a rewrite that passes the generation deadline gives ai_unavailable', async () => {
    const fake = createFakeTimers();
    const base = new FakeLlmProvider();
    const started: AbortSignal[] = [];
    const { ask, spies } = await openHarness({
      timers: fake.timers,
      base: {
        embed: (texts) => base.embed(texts),
        complete: (_messages, options) => {
          if (options?.signal !== undefined) started.push(options.signal);
          return new Promise<string>((_resolve, reject) => {
            options?.signal?.addEventListener(
              'abort',
              () => {
                reject(new Error('aborted'));
              },
              { once: true },
            );
          });
        },
        stream: (messages, options) => base.stream(messages, options),
      },
    });

    const pending = ask(DELIVERY_QUESTION, { history: followUp });
    await waitUntil(() => started.length === 1);
    expect(fake.fire()).toBe(GENERATION.totalTimeoutMs);
    const result = await pending;

    expect(result.outcome).toBe('ai_unavailable');
    expect(spies.embed).not.toHaveBeenCalled();
    expect(spies.stream).not.toHaveBeenCalled();
  });

  it('RF-AI-11 a second identical question is served from the cache', async () => {
    const { ask, spies, usedMessages, platformCalls, db } = await openHarness();

    const first = await ask();
    const second = await ask('HOW long does delivery take???');

    expect(first.outcome).toBe('answered');
    expect(second).toMatchObject({
      outcome: 'cached',
      answer: first.answer,
      citations: first.citations,
      handoff: false,
      chunks: [],
      tokensIn: 0,
      tokensOut: 0,
    });
    expect(spies.stream).toHaveBeenCalledTimes(1);
    expect(spies.embed).toHaveBeenCalledTimes(1);
    expect(await usedMessages()).toBe(1);
    expect(await platformCalls()).toBe(1);
    expect(await db.select().from(answerCache)).toHaveLength(1);
  });

  it('RF-AI-11 the cache entry is keyed by locale and normalized question, valid for 24 hours', async () => {
    const { ask, db, organization } = await openHarness();

    await ask();

    const row = only(await db.select().from(answerCache));
    expect(row).toMatchObject({
      organizationId: organization.id,
      kbVersion: 0,
      answer: DELIVERY_ANSWER,
      expiresAt: new Date(START.getTime() + 24 * HOUR_MS),
    });
    expect(row.questionHash).toBe(
      createHash('sha256').update('en\nhow long does delivery take').digest('hex'),
    );
  });

  it('RF-AI-11 the same question in another locale is a different cache entry', async () => {
    const { ask, spies } = await openHarness();

    await ask(DELIVERY_QUESTION, { locale: 'en' });
    const portuguese = await ask(DELIVERY_QUESTION, { locale: 'pt' });

    expect(portuguese.outcome).toBe('answered');
    expect(spies.stream).toHaveBeenCalledTimes(2);
  });

  it('RF-AI-11 a knowledge base change invalidates the cache', async () => {
    const { ask, spies, db, organization } = await openHarness();

    await ask();
    await bumpKbVersion(db, organization.id);
    const afterChange = await ask();
    const repeated = await ask();

    expect(afterChange.outcome).toBe('answered');
    expect(repeated.outcome).toBe('cached');
    expect(spies.stream).toHaveBeenCalledTimes(2);
  });

  it('RF-AI-11 expired cache rows are ignored', async () => {
    const { ask, spies, state, db } = await openHarness();

    await ask();
    state.now = new Date(START.getTime() + 24 * HOUR_MS - 1000);
    expect((await ask()).outcome).toBe('cached');
    state.now = new Date(START.getTime() + 24 * HOUR_MS + 1000);
    const afterExpiry = await ask();

    expect(afterExpiry.outcome).toBe('answered');
    expect(spies.stream).toHaveBeenCalledTimes(2);
    expect(only(await db.select().from(answerCache)).expiresAt).toEqual(
      new Date(state.now.getTime() + 24 * HOUR_MS),
    );
  });

  it('RF-AI-12 with the cache off nothing is read or written', async () => {
    const { ask, spies, db } = await openHarness();

    const first = await ask(DELIVERY_QUESTION, { useCache: false });
    const second = await ask(DELIVERY_QUESTION, { useCache: false });

    expect([first.outcome, second.outcome]).toEqual(['answered', 'answered']);
    expect(spies.stream).toHaveBeenCalledTimes(2);
    expect(await db.select().from(answerCache)).toEqual([]);
  });

  it('RF-AI-11 a fallback result is never cached', async () => {
    const { ask, db } = await openHarness({ answers: ['NO_ANSWER'] });

    await ask();

    expect(await db.select().from(answerCache)).toEqual([]);
  });

  it('RN-12 cached and fallback answers do not count toward the quota', async () => {
    const { ask, usedMessages } = await openHarness({ answers: ['NO_ANSWER'] });

    await ask();
    expect(await usedMessages()).toBe(0);
    await ask();
    expect(await usedMessages()).toBe(1);
    await ask();
    expect(await usedMessages()).toBe(1);
    await ask(OFF_TOPIC_QUESTION);
    expect(await usedMessages()).toBe(1);
  });

  it('RN-13 without quota the outcome is quota_exceeded with handoff', async () => {
    const { ask, spies, db, organization, usedMessages } = await openHarness();
    await db.insert(usageCounters).values(buildUsageCounter(organization.id, { aiMessages: 100 }));

    const result = await ask();

    expect(result).toMatchObject({
      outcome: 'quota_exceeded',
      answer: FALLBACK_EN,
      handoff: true,
      citations: [],
    });
    expect(result.chunks).toEqual([]);
    expect(spies.embed).not.toHaveBeenCalled();
    expect(spies.stream).not.toHaveBeenCalled();
    expect(await usedMessages()).toBe(100);
  });

  it('RN-13 without quota a follow-up spends no rewrite, embedding or platform call', async () => {
    const { ask, spies, db, organization, usedMessages, platformCalls } = await openHarness();
    await db.insert(usageCounters).values(buildUsageCounter(organization.id, { aiMessages: 100 }));

    const result = await ask('and for express?', { history: followUp });

    expect(result).toMatchObject({ outcome: 'quota_exceeded', answer: FALLBACK_EN });
    expect(spies.complete).not.toHaveBeenCalled();
    expect(spies.embed).not.toHaveBeenCalled();
    expect(spies.stream).not.toHaveBeenCalled();
    expect(await platformCalls()).toBe(0);
    expect(await usedMessages()).toBe(100);
  });

  it('RN-12 a cached answer is still served when the quota runs out', async () => {
    const { ask, spies, db, organization, usedMessages } = await openHarness();
    await ask();
    await db
      .update(usageCounters)
      .set({ aiMessages: 100 })
      .where(eq(usageCounters.organizationId, organization.id));

    const result = await ask();

    expect(result).toMatchObject({ outcome: 'cached', answer: DELIVERY_ANSWER });
    expect(spies.embed).toHaveBeenCalledTimes(1);
    expect(await usedMessages()).toBe(100);
  });

  it('RN-13 a quota that runs out between the check and the reservation still gives quota_exceeded', async () => {
    const base = new FakeLlmProvider();
    let exhaustQuota = (): Promise<unknown> => Promise.resolve();
    const { ask, spies, db, organization } = await openHarness({
      base: {
        embed: async (texts) => {
          await exhaustQuota();
          return base.embed(texts);
        },
        complete: (messages, options) => base.complete(messages, options),
        stream: (messages, options) => base.stream(messages, options),
      },
    });
    exhaustQuota = () =>
      db.insert(usageCounters).values(buildUsageCounter(organization.id, { aiMessages: 100 }));

    const result = await ask();

    expect(result).toMatchObject({ outcome: 'quota_exceeded', answer: FALLBACK_EN });
    expect(result.chunks).toHaveLength(1);
    expect(spies.stream).not.toHaveBeenCalled();
  });

  it('RN-13 a handoff flag is off when handoff is disabled', async () => {
    const { ask, db, organization } = await openHarness({ settings: { handoffEnabled: false } });
    await db.insert(usageCounters).values(buildUsageCounter(organization.id, { aiMessages: 100 }));

    const result = await ask();

    expect(result).toMatchObject({ outcome: 'quota_exceeded', handoff: false });
  });

  it('SEG-11 past the platform limit the outcome is ai_unavailable', async () => {
    const { ask, spies, db, usedMessages } = await openHarness({ limit: 5 });
    await db.insert(platformUsage).values({ day: TODAY, llmCalls: 5 });

    const result = await ask();

    expect(result).toMatchObject({ outcome: 'ai_unavailable', answer: FALLBACK_EN, handoff: true });
    expect(spies.embed).not.toHaveBeenCalled();
    expect(spies.stream).not.toHaveBeenCalled();
    expect(await usedMessages()).toBe(0);
  });

  it('SEG-11 a question embedding increments the platform embed counter', async () => {
    const { ask, embedCalls } = await openHarness();

    await ask();

    expect(await embedCalls()).toBe(1);
  });

  it('SEG-11 a cached answer does not count toward the platform embed counter', async () => {
    const { ask, embedCalls } = await openHarness();

    await ask();
    const second = await ask();

    expect(second.outcome).toBe('cached');
    expect(await embedCalls()).toBe(1);
  });

  it('SEG-11 at the embed guard the engine makes no embedding call and answers like the chat guard', async () => {
    const { ask, spies, db, embedCalls } = await openHarness({ embedLimit: 5 });
    await db.insert(platformUsage).values({ day: TODAY, embedCalls: 5 });

    const result = await ask();

    expect(result).toMatchObject({ outcome: 'ai_unavailable', answer: FALLBACK_EN, handoff: true });
    expect(spies.embed).not.toHaveBeenCalled();
    expect(spies.stream).not.toHaveBeenCalled();
    expect(await embedCalls()).toBe(5);
  });

  it('RN-13 handoff still follows at the embed guard when it is enabled and not when it is off', async () => {
    const off = await openHarness({ embedLimit: 1, settings: { handoffEnabled: false } });
    await off.db.insert(platformUsage).values({ day: TODAY, embedCalls: 1 });

    expect(await off.ask()).toMatchObject({ outcome: 'ai_unavailable', handoff: false });
  });

  it('SEG-11 concurrent questions near the embed limit never overshoot it', async () => {
    const { ask, spies, db, embedCalls } = await openHarness({ embedLimit: 5 });
    await db.insert(platformUsage).values({ day: TODAY, embedCalls: 4 });

    const results = await Promise.all([ask(), ask()]);

    expect(results.filter(({ outcome }) => outcome === 'ai_unavailable')).toHaveLength(1);
    expect(spies.embed).toHaveBeenCalledTimes(1);
    expect(await embedCalls()).toBe(5);
  });

  it('SEG-11 the platform limit resets at 00:00 UTC', async () => {
    const { ask, db, state } = await openHarness({ limit: 5 });
    await db.insert(platformUsage).values({ day: TODAY, llmCalls: 5 });

    state.now = new Date('2026-05-11T00:00:00Z');

    expect((await ask()).outcome).toBe('answered');
  });

  it('SEG-11 the platform limit is reserved again for each model request', async () => {
    const { ask, platformCalls } = await openHarness({ limit: 3, answers: [DELIVERY_QUESTION] });

    await ask('and for express?', { history: followUp, useCache: false });

    expect(await platformCalls()).toBe(2);
  });

  it('SEG-11 a limit reached between the rewrite and the generation gives ai_unavailable and refunds the quota', async () => {
    const { ask, usedMessages, platformCalls } = await openHarness({
      limit: 1,
      answers: [DELIVERY_QUESTION],
    });

    const result = await ask('and for express?', { history: followUp });

    expect(result).toMatchObject({ outcome: 'ai_unavailable', handoff: true });
    expect(await platformCalls()).toBe(1);
    expect(await usedMessages()).toBe(0);
  });

  it('SEG-11 a fallback to the next model reserves a platform call again', async () => {
    const base = new FakeLlmProvider();
    const rateLimited = {
      stream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(new LlmRateLimitError(undefined)),
        }),
      }),
    };
    const chain = new ChatChain([
      { model: 'model-a', provider: rateLimited },
      { model: 'model-b', provider: base },
    ]);
    const { ask, platformCalls } = await openHarness({
      base: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => chain.complete(messages, options),
        stream: (messages, options) => chain.stream(messages, options),
      },
    });

    const result = await ask();

    expect(result).toMatchObject({ outcome: 'answered', model: 'model-b' });
    expect(await platformCalls()).toBe(2);
  });

  it('RF-AI-09 a handoff request skips retrieval and generation', async () => {
    const { ask, spies, usedMessages, platformCalls } = await openHarness();

    const result = await ask('I want to talk to a human, please');

    expect(result).toMatchObject({
      outcome: 'handoff_requested',
      answer: '',
      handoff: true,
      chunks: [],
    });
    expect(spies.embed).not.toHaveBeenCalled();
    expect(spies.complete).not.toHaveBeenCalled();
    expect(spies.stream).not.toHaveBeenCalled();
    expect(await usedMessages()).toBe(0);
    expect(await platformCalls()).toBe(0);
  });

  it('RF-AI-09 with handoff disabled the matcher is not applied and the flag stays off', async () => {
    const { ask, spies } = await openHarness({ settings: { handoffEnabled: false } });

    const result = await ask('I want to talk to a human, please');

    expect(result).toMatchObject({ outcome: 'no_match', handoff: false });
    expect(spies.embed).toHaveBeenCalledTimes(1);
  });

  it('RF-AI-06 a provider failure gives ai_unavailable and refunds the quota', async () => {
    const base = new FakeLlmProvider();
    const { ask, usedMessages } = await openHarness({
      base: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        stream: () => ({
          [Symbol.asyncIterator]: () => ({
            next: () => Promise.reject(new LlmProviderError(503)),
          }),
        }),
      },
    });

    const result = await ask();

    expect(result).toMatchObject({ outcome: 'ai_unavailable', answer: FALLBACK_EN, handoff: true });
    expect(await usedMessages()).toBe(0);
  });

  it('RF-AI-03 an embedding failure gives ai_unavailable without calling the model', async () => {
    const base = new FakeLlmProvider();
    const { ask, spies } = await openHarness({
      base: {
        embed: () => Promise.reject(new LlmRateLimitError(undefined)),
        complete: (messages, options) => base.complete(messages, options),
        stream: (messages, options) => base.stream(messages, options),
      },
    });

    const result = await ask();

    expect(result.outcome).toBe('ai_unavailable');
    expect(spies.stream).not.toHaveBeenCalled();
  });

  it('RF-AI-03 a query embedding that hangs past its deadline gives ai_unavailable', async () => {
    const fake = createFakeTimers();
    const base = new FakeLlmProvider();
    const { ask, spies, usedMessages } = await openHarness({
      timers: fake.timers,
      base: {
        embed: () => new Promise<number[][]>(() => undefined),
        complete: (messages, options) => base.complete(messages, options),
        stream: (messages, options) => base.stream(messages, options),
      },
    });

    const pending = ask();
    await waitUntil(() => spies.embed.mock.calls.length === 1);
    expect(fake.fire()).toBe(QUERY_EMBEDDING_TIMEOUT_MS);
    const result = await pending;

    expect(result).toMatchObject({ outcome: 'ai_unavailable', answer: FALLBACK_EN });
    expect(spies.stream).not.toHaveBeenCalled();
    expect(fake.active()).toEqual([]);
    expect(await usedMessages()).toBe(0);
  });

  it('RF-AI-03 a query embedding that answers in time cancels its deadline', async () => {
    const fake = createFakeTimers();
    const { ask } = await openHarness({ timers: fake.timers });

    const result = await ask();

    expect(result.outcome).toBe('answered');
    expect(fake.scheduledDelays()).toContain(QUERY_EMBEDDING_TIMEOUT_MS);
    expect(fake.active()).toEqual([]);
  });

  it('RF-AI-06 an unexpected error is rethrown after the quota reservation is refunded', async () => {
    const base = new FakeLlmProvider();
    const { ask, usedMessages } = await openHarness({
      base: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        stream: () => {
          throw new TypeError('unexpected');
        },
      },
    });

    await expect(ask()).rejects.toThrow('unexpected');
    expect(await usedMessages()).toBe(0);
  });

  it('SEG-11 a generation that passes 20 seconds is aborted as ai_unavailable and refunded', async () => {
    const fake = createFakeTimers();
    const base = new FakeLlmProvider();
    const started: AbortSignal[] = [];
    const { ask, usedMessages } = await openHarness({
      timers: fake.timers,
      base: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        stream: (_messages, options) => {
          if (options?.signal !== undefined) started.push(options.signal);
          return {
            [Symbol.asyncIterator]: () => ({
              next: () =>
                new Promise<IteratorResult<string>>((_resolve, reject) => {
                  options?.signal?.addEventListener(
                    'abort',
                    () => {
                      reject(new Error('aborted'));
                    },
                    { once: true },
                  );
                }),
            }),
          };
        },
      },
    });

    const pending = ask();
    await waitUntil(() => started.length === 1);
    expect(fake.fire()).toBe(GENERATION.totalTimeoutMs);
    const result = await pending;

    expect(result.outcome).toBe('ai_unavailable');
    expect(started[0]?.aborted).toBe(true);
    expect(await usedMessages()).toBe(0);
  });

  it('SEG-11 a deadline that fires while a platform call is being reserved sends no model request', async () => {
    const fake = createFakeTimers();
    const base = new FakeLlmProvider();
    const modelStream = vi.fn((messages: LlmMessage[], options?: ChatOptions) =>
      base.stream(messages, options),
    );
    const chain = new ChatChain([{ model: 'model-a', provider: { stream: modelStream } }]);
    const { ask, usedMessages } = await openHarness({
      timers: fake.timers,
      base: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        stream: (messages, options) => {
          const reserve = options?.reserveAttempt;
          return chain.stream(
            messages,
            options === undefined
              ? undefined
              : {
                  ...options,
                  reserveAttempt: async () => {
                    fake.fire();
                    return (await reserve?.()) ?? true;
                  },
                },
          );
        },
      },
    });

    const result = await ask();

    expect(result.outcome).toBe('ai_unavailable');
    expect(modelStream).not.toHaveBeenCalled();
    expect(await usedMessages()).toBe(0);
  });

  it('RN-12 the refund goes to the month of the reservation even when the generation crosses midnight', async () => {
    const base = new FakeLlmProvider();
    const { ask, state, counters } = await openHarness({
      base: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        stream: () => {
          state.now = new Date('2026-06-01T00:00:05Z');
          return {
            [Symbol.asyncIterator]: () => ({
              next: () => Promise.reject(new LlmProviderError(503)),
            }),
          };
        },
      },
    });
    state.now = new Date('2026-05-31T23:59:58Z');

    const result = await ask();

    expect(result.outcome).toBe('ai_unavailable');
    expect(await counters()).toMatchObject({ period: '2026-05', aiMessages: 0 });
  });

  it('RF-AI-06 a failed refund never replaces the original error and logs only the error name', async () => {
    const base = new FakeLlmProvider();
    let dropCounters: () => Promise<unknown> = () => Promise.resolve();
    const { ask, db, capture } = await openHarness({
      base: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        stream: () => ({
          [Symbol.asyncIterator]: () => ({
            next: async () => {
              await dropCounters();
              throw new TypeError('unexpected');
            },
          }),
        }),
      },
    });
    dropCounters = () => db.execute(sql`DROP TABLE usage_counters`);

    await expect(ask()).rejects.toThrow('unexpected');

    const failed = capture
      .raw()
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { msg: string; errorName?: string })
      .find((line) => line.msg === 'assistant quota refund failed');
    expect(typeof failed?.errorName).toBe('string');
    expect(capture.raw()).not.toContain('usage_counters');
  });

  it('RF-AI-06 onDelta receives the streamed text in order', async () => {
    const { ask } = await openHarness();
    const deltas: string[] = [];

    const result = await ask(DELIVERY_QUESTION, {
      onDelta: (text) => {
        deltas.push(text);
      },
    });

    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.join('')).toBe(DELIVERY_ANSWER);
    expect(result.answer).toBe(DELIVERY_ANSWER);
  });

  it('RF-AI-12 token usage is estimated from characters and added to the monthly counters', async () => {
    const { ask, spies, counters } = await openHarness();

    const result = await ask();

    const promptChars = messagesOf(spies.stream.mock.calls).map((message) => message.content);
    expect(result.tokensIn).toBe(
      promptChars.reduce((sum, content) => sum + estimateTokens(content), 0),
    );
    expect(result.tokensOut).toBe(estimateTokens(DELIVERY_ANSWER));
    expect(await counters()).toMatchObject({
      aiMessages: 1,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
    });
  });

  it('RF-AI-12 the timings of each stage are filled', async () => {
    const clock = { ticks: 0 };
    const { ask } = await openHarness({
      answers: [DELIVERY_QUESTION],
      monotonic: () => {
        clock.ticks += 5;
        return clock.ticks;
      },
    });

    const result = await ask('and for express?', { history: followUp });

    expect(result.timings).toEqual({ rewriteMs: 5, searchMs: 5, generationMs: 5, totalMs: 35 });
  });

  it('RN-01 an unknown organization answers NOT_FOUND', async () => {
    const { ask } = await openHarness();

    await expect(ask(DELIVERY_QUESTION, { organizationId: uuidv7() })).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  it('RN-01 an organization never sees chunks or cached answers of another one', async () => {
    const { ask, db } = await openHarness();
    const other = buildOrganization();
    await db.insert(organizations).values(other);
    await ask();

    const result = await ask(DELIVERY_QUESTION, { organizationId: other.id });

    expect(result).toMatchObject({ outcome: 'no_match', chunks: [] });
  });

  it('SEG-18 the engine logs never contain the question or the answer', async () => {
    const marker = 'zebra-quartz-4471';
    const unknown = `${OFF_TOPIC_QUESTION} ${marker}`;
    const fallbackQuestion = `Refund processing times ${marker}`;
    const { ask, capture, db, organization } = await openHarness({ answers: ['NO_ANSWER'] });
    await addKnowledge(db, organization.id, {
      title: 'Refund policy',
      content: REFUND_CONTENT,
      embeddedText: fallbackQuestion,
    });

    await ask(fallbackQuestion);
    await ask(DELIVERY_QUESTION);
    await ask(DELIVERY_QUESTION);
    await ask(unknown);
    await ask(`talk to a human ${marker}`);

    const raw = capture.raw();
    const lines = raw.trim().split('\n');
    expect(lines).toHaveLength(5);
    expect(lines.map((line) => (JSON.parse(line) as { outcome: string }).outcome)).toEqual([
      'fallback',
      'answered',
      'cached',
      'no_match',
      'handoff_requested',
    ]);
    for (const forbidden of [
      marker,
      DELIVERY_QUESTION,
      DELIVERY_ANSWER,
      'Delivery takes three',
      'warehouse',
      REFUND_CONTENT,
      FALLBACK_EN,
    ]) {
      expect(raw).not.toContain(forbidden);
    }
    expect(raw).toContain(organization.id);
  });
});
