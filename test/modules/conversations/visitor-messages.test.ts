import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { ASSISTANT_DEFAULTS } from '../../../src/config/assistant.js';
import { createLogger } from '../../../src/config/logger.js';
import { VISITOR_LIMITS } from '../../../src/config/widget.js';
import {
  conversations,
  documents,
  messages,
  usageCounters,
} from '../../../src/database/schema/index.js';
import { LlmProviderError } from '../../../src/llm/errors.js';
import { FakeLlmProvider } from '../../../src/llm/fake-provider.js';
import type { LlmProvider } from '../../../src/llm/types.js';
import { getUsage } from '../../../src/modules/assistant/quota.js';
import { webOrigin } from '../../fixtures/app.js';
import { buildUsageCounter } from '../../helpers/assistant-rows.js';
import { captureLines } from '../../helpers/log-capture.js';
import {
  CHAT_NOW,
  DELIVERY_ANSWER_TEXT,
  DELIVERY_KNOWLEDGE,
  deltaText,
  setupVisitorChat,
} from '../../helpers/visitor-chat.js';
import { buildConversation, buildMessage } from '../../helpers/widget-rows.js';
import { addVisitorSession } from '../../helpers/widget-public-rows.js';

const QUESTION = DELIVERY_ANSWER_TEXT;
const OFF_TOPIC = 'What is the airspeed of an unladen swallow?';
const FALLBACK_EN = ASSISTANT_DEFAULTS.fallback.en;
const HANDOFF_ON = { handoffEnabled: true };
const HANDOFF_OFF = { handoffEnabled: false };

const unavailableProvider = (failure: Error): LlmProvider => ({
  embed: () => Promise.reject(failure),
  complete: () => Promise.reject(failure),
  stream: () => {
    throw failure;
  },
});

const streamThenFail = (parts: readonly string[], failure: Error): AsyncIterable<string> => ({
  [Symbol.asyncIterator]: () => {
    const pending = [...parts];
    return {
      next: (): Promise<IteratorResult<string>> => {
        const value = pending.shift();
        return value === undefined
          ? Promise.reject(failure)
          : Promise.resolve({ value, done: false });
      },
    };
  },
});

describe('POST /api/widget/messages', () => {
  it('RF-WID-05 a visitor message is answered with deltas and a final message with citations', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const { response, body } = await chat.reply(QUESTION, { pageUrl: 'https://shop.example/cart' });

    expect(response.status).toBe(200);
    expect(body.status).toBe('ai');
    expect(body.message).toMatchObject({
      authorType: 'visitor',
      content: QUESTION,
      status: 'final',
      canRate: false,
    });
    expect(body.answer).toMatchObject({
      authorType: 'ai',
      status: 'final',
      canRate: true,
      offerHandoff: false,
      citations: [
        {
          ordinal: 1,
          documentTitle: 'Delivery policy',
          snippet: DELIVERY_ANSWER_TEXT,
          sourceUrl: 'https://shop.example/delivery',
        },
      ],
    });
    const answer = body.answer;
    if (answer === null) throw new Error('expected an answer');
    expect(answer.content).toContain(DELIVERY_ANSWER_TEXT);
    const deltas = chat.events('message:delta');
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.every((delta) => (delta as { messageId: string }).messageId === answer.id)).toBe(
      true,
    );
    expect(deltaText(deltas)).toBe(answer.content);
    expect(chat.events('message:done')).toEqual([answer]);
    expect(answer).toMatchObject({ feedback: null });
    expect(chat.events('typing')).toEqual([
      { isTyping: true, by: 'ai' },
      { isTyping: false, by: 'ai' },
    ]);
    expect(
      chat.spy.visitorEvents.map(({ event }) => event).filter((event) => event !== 'message:delta'),
    ).toEqual(['message:new', 'typing', 'message:done', 'typing']);
    expect(chat.events('message:new')).toEqual([body.message]);
  });

  it('RF-WID-05 persists the conversation, both messages, the citation snapshot and the usage', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const { body } = await chat.reply(QUESTION, {
      clientId: 'client-1',
      pageUrl: 'https://shop.example/cart',
    });

    const [conversation] = await chat.storedConversations();
    expect(conversation).toMatchObject({
      id: body.message.conversationId,
      visitorId: chat.visitorId,
      status: 'ai',
      locale: 'en',
      pageUrl: 'https://shop.example/cart',
      lastMessageAt: CHAT_NOW,
    });
    const [visitorRow, aiRow] = await chat.storedMessages();
    expect(visitorRow).toMatchObject({
      authorType: 'visitor',
      content: QUESTION,
      status: 'final',
      clientId: 'client-1',
      isInternalNote: false,
    });
    expect(aiRow).toMatchObject({
      id: body.answer?.id,
      authorType: 'ai',
      status: 'final',
      outcome: 'answered',
      clientId: null,
    });
    expect(aiRow?.tokensIn).toBeGreaterThan(0);
    expect(aiRow?.tokensOut).toBeGreaterThan(0);
    expect(aiRow?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(await chat.storedCitations()).toMatchObject([
      {
        messageId: aiRow?.id,
        documentTitle: 'Delivery policy',
        sourceUrl: 'https://shop.example/delivery',
        ordinal: 1,
        snippet: DELIVERY_ANSWER_TEXT,
      },
    ]);
    expect(await chat.storedUnanswered()).toEqual([]);
    expect((await getUsage(chat.db, chat.organizationId, CHAT_NOW)).used).toBe(1);
  });

  it('RF-WID-05 a document deleted while the answer streams keeps the citation snapshot without its ids', async () => {
    const base = new FakeLlmProvider();
    let deleteKnowledge = (): Promise<unknown> => Promise.resolve();
    const chat = await setupVisitorChat({
      knowledge: [DELIVERY_KNOWLEDGE],
      llm: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        async *stream(messages, options) {
          await deleteKnowledge();
          yield* base.stream(messages, options);
        },
      },
    });
    deleteKnowledge = () =>
      chat.db.delete(documents).where(eq(documents.organizationId, chat.organizationId));

    const { response, body } = await chat.reply(QUESTION);

    expect(response.status).toBe(200);
    expect(body.answer).toMatchObject({
      canRate: true,
      citations: [{ ordinal: 1, documentTitle: 'Delivery policy', snippet: DELIVERY_ANSWER_TEXT }],
    });
    expect(await chat.storedCitations()).toMatchObject([
      { documentId: null, chunkId: null, documentTitle: 'Delivery policy', ordinal: 1 },
    ]);
    const aiRow = (await chat.storedMessages()).find((row) => row.authorType === 'ai');
    expect(aiRow).toMatchObject({ status: 'final', outcome: 'answered' });
  });

  it('RN-17 the visitor payloads expose no chunk ids, scores, outcome or staff data', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const { body } = await chat.reply(QUESTION);

    const answer = body.answer;
    if (answer === null) throw new Error('expected an answer');
    const fields = [
      'authorName',
      'canRate',
      'citations',
      'content',
      'conversationId',
      'createdAt',
      'feedback',
      'id',
      'offerHandoff',
      'status',
      'authorType',
    ];
    expect(Object.keys(answer).sort()).toEqual([...fields].sort());
    expect(Object.keys(body.message).sort()).toEqual([...fields].sort());
    expect(Object.keys(answer.citations[0] ?? {})).toEqual([
      'ordinal',
      'documentTitle',
      'snippet',
      'sourceUrl',
    ]);
    expect(answer.authorName).toBeNull();
  });

  it('RN-26 a message over 1,000 characters answers VALIDATION_FAILED and stores nothing', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const tooLong = await chat.send('a'.repeat(VISITOR_LIMITS.messageMaxLength + 1));
    const blank = await chat.send('   ');
    const exact = await chat.send('a'.repeat(VISITOR_LIMITS.messageMaxLength));

    expect(tooLong.status).toBe(400);
    expect(tooLong.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(blank.status).toBe(400);
    expect(exact.status).toBe(200);
    expect(await chat.storedMessages()).toHaveLength(2);
  });

  it('the same clientId twice stores one message and answers once', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const first = await chat.reply(QUESTION, { clientId: 'retry-1' });
    const second = await chat.reply(QUESTION, { clientId: 'retry-1' });

    expect(second.response.status).toBe(200);
    expect(second.body.message).toEqual(first.body.message);
    expect(second.body.answer).toBeNull();
    const stored = await chat.storedMessages();
    expect(stored.map((row) => row.authorType)).toEqual(['visitor', 'ai']);
    expect(chat.events('message:new')).toHaveLength(1);
    expect(chat.events('message:done')).toHaveLength(1);
  });

  it('the same clientId sent in parallel stores one message and answers once', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const results = await Promise.all([
      chat.reply(QUESTION, { clientId: 'parallel-1' }),
      chat.reply(QUESTION, { clientId: 'parallel-1' }),
    ]);

    expect(results.map(({ response }) => response.status)).toEqual([200, 200]);
    const [first, second] = results;
    expect(second.body.message.id).toBe(first.body.message.id);
    expect((await chat.storedMessages()).map((row) => row.authorType)).toEqual(['visitor', 'ai']);
    expect(await chat.storedConversations()).toHaveLength(1);
    expect(results.filter(({ body }) => body.answer !== null)).toHaveLength(1);
  });

  it('RN-18 two visitors may reuse a clientId and each message lands in its own conversation', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });
    const other = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW, { locale: 'en' });

    const mine = await chat.sendAs(chat.seed.token, QUESTION, { clientId: 'shared-id' });
    const theirs = await chat.sendAs(other.token, QUESTION, { clientId: 'shared-id' });

    expect(mine.status).toBe(200);
    expect(theirs.status).toBe(200);
    const conversationsFound = await chat.storedConversations();
    expect(conversationsFound.map((row) => row.visitorId).sort()).toEqual(
      [chat.visitorId, other.row.id].sort(),
    );
    expect(chat.events('message:new')).toHaveLength(1);
    expect(chat.events('message:done')).toHaveLength(1);
    const visitorRows = (await chat.storedMessages()).filter((row) => row.authorType === 'visitor');
    expect(visitorRows).toHaveLength(2);
    expect(new Set(visitorRows.map((row) => row.conversationId)).size).toBe(2);
  });

  it('RN-16 the first message after closing opens a new conversation', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });
    const first = await chat.reply(QUESTION);
    await chat.db
      .update(conversations)
      .set({ status: 'closed', closedAt: CHAT_NOW, closedBy: 'visitor' })
      .where(eq(conversations.id, first.body.message.conversationId));

    const second = await chat.reply(QUESTION);

    expect(second.body.message.conversationId).not.toBe(first.body.message.conversationId);
    expect(second.body.status).toBe('ai');
    const found = await chat.storedConversations();
    expect(found.map((row) => row.status).sort()).toEqual(['ai', 'closed']);
    expect(await chat.storedMessages(first.body.message.conversationId)).toHaveLength(2);
    expect(await chat.storedMessages(second.body.message.conversationId)).toHaveLength(2);
  });

  it('RN-12 a cached answer does not count in the quota', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    await chat.reply(QUESTION);
    const second = await chat.reply(QUESTION);

    expect(second.body.answer).toMatchObject({ canRate: true });
    const aiRows = (await chat.storedMessages()).filter((row) => row.authorType === 'ai');
    expect(aiRows.map((row) => row.outcome)).toEqual(['answered', 'cached']);
    expect(second.body.answer?.citations).toHaveLength(1);
    expect((await getUsage(chat.db, chat.organizationId, CHAT_NOW)).used).toBe(1);
  });

  it('deltas never start with NO_ANSWER text and the fallback replaces the answer', async () => {
    const chat = await setupVisitorChat({
      knowledge: [DELIVERY_KNOWLEDGE],
      answers: ['NO_ANSWER'],
    });

    const { body } = await chat.reply(QUESTION);

    expect(chat.events('message:delta')).toEqual([]);
    expect(body.answer).toMatchObject({ content: FALLBACK_EN, canRate: false });
    const aiRow = (await chat.storedMessages()).find((row) => row.authorType === 'ai');
    expect(aiRow).toMatchObject({ outcome: 'fallback', content: FALLBACK_EN });
  });

  it('RN-10 a fallback replaces the streamed text in message:done', async () => {
    const chat = await setupVisitorChat({
      knowledge: [DELIVERY_KNOWLEDGE],
      answers: ['Delivery takes about three days without any source.'],
    });

    const { body } = await chat.reply(QUESTION);

    expect(deltaText(chat.events('message:delta'))).toBe(
      'Delivery takes about three days without any source.',
    );
    expect(chat.events('message:done')).toEqual([body.answer]);
    expect(body.answer).toMatchObject({ content: FALLBACK_EN, citations: [] });
    expect(await chat.storedCitations()).toEqual([]);
    expect(await chat.storedUnanswered()).toMatchObject([
      { normalizedText: 'delivery takes three business days' },
    ]);
  });

  it('RN-09 no_match stores an unanswered question with the normalized text', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const { body } = await chat.reply(OFF_TOPIC);

    expect(body.answer).toMatchObject({
      content: FALLBACK_EN,
      canRate: false,
      offerHandoff: false,
    });
    expect(chat.events('message:delta')).toEqual([]);
    const aiRow = (await chat.storedMessages()).find((row) => row.authorType === 'ai');
    expect(aiRow).toMatchObject({ outcome: 'no_match', content: FALLBACK_EN });
    expect(await chat.storedUnanswered()).toMatchObject([
      {
        messageId: body.message.id,
        normalizedText: 'what is the airspeed of an unladen swallow',
      },
    ]);
  });

  it('RF-AI-09 two fallbacks in a row set offerHandoff', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });

    const first = await chat.reply(OFF_TOPIC);
    const second = await chat.reply(OFF_TOPIC);
    const third = await chat.reply(OFF_TOPIC);

    expect(first.body.answer?.offerHandoff).toBe(false);
    expect(second.body.answer?.offerHandoff).toBe(true);
    expect(third.body.answer?.offerHandoff).toBe(true);
    expect(second.body.status).toBe('ai');
    expect(chat.events('message:done')).toMatchObject([
      { offerHandoff: false },
      { offerHandoff: true },
      { offerHandoff: true },
    ]);
  });

  it('RF-AI-09 an answer between two fallbacks resets the offer, and a disabled handoff never offers', async () => {
    const mixed = await setupVisitorChat({
      assistant: HANDOFF_ON,
      knowledge: [DELIVERY_KNOWLEDGE],
    });
    await mixed.reply(OFF_TOPIC);
    await mixed.reply(QUESTION);
    const afterAnswer = await mixed.reply(OFF_TOPIC);
    const disabled = await setupVisitorChat({ assistant: HANDOFF_OFF });
    await disabled.reply(OFF_TOPIC);
    const secondWithoutHandoff = await disabled.reply(OFF_TOPIC);

    expect(afterAnswer.body.answer?.offerHandoff).toBe(false);
    expect(secondWithoutHandoff.body.answer?.offerHandoff).toBe(false);
  });

  it('RF-AI-09 a handoff expression moves the conversation to waiting with a system message', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });

    const { response, body } = await chat.reply('I want to talk to a human please');

    expect(response.status).toBe(200);
    expect(body.answer).toBeNull();
    expect(body.status).toBe('waiting');
    const [conversation] = await chat.storedConversations();
    expect(conversation).toMatchObject({
      status: 'waiting',
      handoffReason: 'expression',
      handoffAt: CHAT_NOW,
    });
    const stored = await chat.storedMessages();
    expect(stored.map((row) => [row.authorType, row.content])).toEqual([
      ['visitor', 'I want to talk to a human please'],
      ['system', 'handoff_requested'],
    ]);
    expect(chat.events('message:new')).toMatchObject([
      { authorType: 'visitor' },
      { authorType: 'system', content: 'handoff_requested' },
    ]);
    expect(chat.events('conversation:status')).toEqual([{ status: 'waiting' }]);
    expect(chat.events('message:done')).toEqual([]);
    expect(chat.events('typing')).toEqual([
      { isTyping: true, by: 'ai' },
      { isTyping: false, by: 'ai' },
    ]);
  });

  it('a handoff expression with the handoff disabled stays with the assistant', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_OFF });

    const { body } = await chat.reply('I want to talk to a human please');

    expect(body.status).toBe('ai');
    expect(body.answer).toMatchObject({ content: FALLBACK_EN });
    expect(chat.events('conversation:status')).toEqual([]);
  });

  it('RN-13 without quota the conversation goes to waiting when handoff is on', async () => {
    const chat = await setupVisitorChat({
      assistant: HANDOFF_ON,
      knowledge: [DELIVERY_KNOWLEDGE],
    });
    await chat.db
      .insert(usageCounters)
      .values(buildUsageCounter(chat.organizationId, { period: '2026-06', aiMessages: 100 }));

    const { body } = await chat.reply(QUESTION);

    expect(body.status).toBe('waiting');
    expect(body.answer).toMatchObject({
      content: FALLBACK_EN,
      canRate: false,
      offerHandoff: false,
    });
    expect(await chat.storedConversations()).toMatchObject([
      { status: 'waiting', handoffReason: 'quota' },
    ]);
    const aiRow = (await chat.storedMessages()).find((row) => row.authorType === 'ai');
    expect(aiRow).toMatchObject({ outcome: 'quota_exceeded', content: FALLBACK_EN });
    expect(chat.events('conversation:status')).toEqual([{ status: 'waiting' }]);
    expect(await chat.storedUnanswered()).toEqual([]);
  });

  it('RN-13 without quota the conversation stays with the assistant when handoff is off', async () => {
    const chat = await setupVisitorChat({
      assistant: HANDOFF_OFF,
      knowledge: [DELIVERY_KNOWLEDGE],
    });
    await chat.db
      .insert(usageCounters)
      .values(buildUsageCounter(chat.organizationId, { period: '2026-06', aiMessages: 100 }));

    const { body } = await chat.reply(QUESTION);

    expect(body.status).toBe('ai');
    expect(body.answer).toMatchObject({ content: FALLBACK_EN });
    expect(await chat.storedConversations()).toMatchObject([{ status: 'ai', handoffReason: null }]);
    expect(chat.events('conversation:status')).toEqual([]);
  });

  it('ai_unavailable behaves like quota', async () => {
    const withHandoff = await setupVisitorChat({
      assistant: HANDOFF_ON,
      llm: unavailableProvider(new LlmProviderError(503)),
    });
    const withoutHandoff = await setupVisitorChat({
      assistant: HANDOFF_OFF,
      llm: unavailableProvider(new LlmProviderError(503)),
    });

    const waiting = await withHandoff.reply(QUESTION);
    const staying = await withoutHandoff.reply(QUESTION);

    expect(waiting.body.status).toBe('waiting');
    expect(waiting.body.answer).toMatchObject({ content: FALLBACK_EN, canRate: false });
    expect(await withHandoff.storedConversations()).toMatchObject([
      { status: 'waiting', handoffReason: 'ai_unavailable' },
    ]);
    expect(staying.body.status).toBe('ai');
    expect(staying.body.answer).toMatchObject({ content: FALLBACK_EN });
    expect(await withoutHandoff.storedConversations()).toMatchObject([{ status: 'ai' }]);
    const aiRow = (await withHandoff.storedMessages()).find((row) => row.authorType === 'ai');
    expect(aiRow).toMatchObject({ outcome: 'ai_unavailable' });
  });

  it('a message in waiting is stored without an AI answer', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });
    const waiting = buildConversation(chat.organizationId, chat.visitorId, {
      status: 'waiting',
      handoffReason: 'visitor_request',
      handoffAt: CHAT_NOW,
    });
    await chat.db.insert(conversations).values(waiting);

    const { response, body } = await chat.reply(QUESTION);

    expect(response.status).toBe(200);
    expect(body.answer).toBeNull();
    expect(body.status).toBe('waiting');
    expect(body.message.conversationId).toBe(waiting.id);
    expect((await chat.storedMessages()).map((row) => row.authorType)).toEqual(['visitor']);
    expect(chat.events('typing')).toEqual([]);
    expect(chat.events('message:new')).toHaveLength(1);
  });

  it('RN-17 internal notes never appear in visitor payloads', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });
    const open = buildConversation(chat.organizationId, chat.visitorId);
    await chat.db.insert(conversations).values(open);
    await chat.db.insert(messages).values(
      buildMessage(chat.organizationId, open.id, {
        authorType: 'agent',
        isInternalNote: true,
        content: 'private note about the refund',
      }),
    );

    const { response } = await chat.reply(QUESTION);

    expect(response.text).not.toContain('private note');
    expect(JSON.stringify(chat.spy.visitorEvents)).not.toContain('private note');
  });

  it('RN-13 a failure after deltas answers 200 with the fallback and keeps content out of the logs', async () => {
    const capture = captureLines();
    const marker = 'zebra-marker-7731';
    const base = new FakeLlmProvider();
    const chat = await setupVisitorChat({
      logger: createLogger({ level: 'debug', destination: capture.destination }),
      knowledge: [DELIVERY_KNOWLEDGE],
      llm: {
        embed: (texts) => base.embed(texts),
        complete: (messages, options) => base.complete(messages, options),
        stream: () => streamThenFail(['Delivery '], new TypeError(`stream broke on ${marker}`)),
      },
    });

    const { response, body } = await chat.reply(QUESTION);

    expect(response.status).toBe(200);
    expect(body.status).toBe('waiting');
    expect(body.answer).toMatchObject({
      authorType: 'ai',
      status: 'final',
      content: FALLBACK_EN,
      canRate: false,
    });
    expect(deltaText(chat.events('message:delta'))).toBe('Delivery ');
    expect(chat.events('message:done')).toEqual([body.answer]);
    expect(chat.events('conversation:status')).toEqual([{ status: 'waiting' }]);
    const aiRow = (await chat.storedMessages()).find((row) => row.authorType === 'ai');
    expect(aiRow).toMatchObject({ id: body.answer?.id, outcome: 'ai_unavailable' });
    expect(await chat.storedConversations()).toMatchObject([
      { status: 'waiting', handoffReason: 'ai_unavailable' },
    ]);
    expect((await getUsage(chat.db, chat.organizationId, CHAT_NOW)).used).toBe(0);
    expect(capture.raw()).toContain('visitor answer failed');
    expect(capture.raw()).not.toContain(marker);
  });

  it('SEG-18 message content never reaches the logs', async () => {
    const capture = captureLines();
    const marker = 'quokka-marker-5512';
    const chat = await setupVisitorChat({
      logger: createLogger({ level: 'debug', destination: capture.destination }),
      knowledge: [DELIVERY_KNOWLEDGE],
    });

    await chat.reply(`${QUESTION} ${marker}`);
    await chat.reply(`Tell me about ${marker}`);

    expect(capture.raw().length).toBeGreaterThan(0);
    expect(capture.raw()).not.toContain(marker);
    expect(capture.raw()).not.toContain(QUESTION);
  });

  it('SEG-11 the eleventh message within a minute answers RATE_LIMITED', async () => {
    const chat = await setupVisitorChat();

    for (let index = 0; index < 10; index += 1) {
      expect((await chat.send(OFF_TOPIC)).status).toBe(200);
    }
    const limited = await chat.send(OFF_TOPIC);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: 60 },
    });
    expect(limited.headers['retry-after']).toBe('60');
    expect(
      (await chat.storedMessages()).filter((row) => row.authorType === 'visitor'),
    ).toHaveLength(10);
  });

  it('SEG-11 the 101st message of the day is rejected and the previous day does not count', async () => {
    const rejected = await setupVisitorChat();
    const allowed = await setupVisitorChat();
    const seedDay = async (chat: typeof rejected, createdAt: Date, total: number) => {
      const open = buildConversation(chat.organizationId, chat.visitorId, {
        lastMessageAt: createdAt,
      });
      await chat.db.insert(conversations).values(open);
      await chat.db
        .insert(messages)
        .values(
          Array.from({ length: total }, () =>
            buildMessage(chat.organizationId, open.id, { createdAt, content: 'earlier' }),
          ),
        );
    };
    await seedDay(rejected, new Date('2026-06-01T00:00:01.000Z'), 100);
    await seedDay(allowed, new Date('2026-05-31T23:59:59.000Z'), 100);

    const limited = await rejected.send(OFF_TOPIC);
    const fresh = await allowed.send(OFF_TOPIC);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: 14 * 60 * 60 },
    });
    expect(fresh.status).toBe(200);
  });

  it('SEG-20 the 21st message of the day in the demo organization is rejected', async () => {
    const demo = await setupVisitorChat({ organization: { isDemo: true } });
    const regular = await setupVisitorChat();
    const seedToday = async (chat: typeof demo) => {
      const open = buildConversation(chat.organizationId, chat.visitorId);
      await chat.db.insert(conversations).values(open);
      await chat.db
        .insert(messages)
        .values(
          Array.from({ length: 20 }, () =>
            buildMessage(chat.organizationId, open.id, { createdAt: CHAT_NOW }),
          ),
        );
    };
    await seedToday(demo);
    await seedToday(regular);

    const limited = await demo.send(OFF_TOPIC);
    const allowed = await regular.send(OFF_TOPIC);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(allowed.status).toBe(200);
  });

  it('requires a valid visitor token and the Origin of the web application', async () => {
    const chat = await setupVisitorChat();
    const body = { content: 'Hello', clientId: uuidv7() };

    const anonymous = await request(chat.app)
      .post('/api/widget/messages')
      .set('Origin', webOrigin)
      .send(body);
    const foreign = await request(chat.app)
      .post('/api/widget/messages')
      .set('Origin', 'https://evil.example')
      .set('Authorization', `Bearer ${chat.seed.token}`)
      .set('X-Relaybird-Key', chat.seed.publicKey)
      .send(body);
    const rotated = await request(chat.app)
      .post('/api/widget/messages')
      .set('Origin', webOrigin)
      .set('Authorization', `Bearer ${chat.seed.token}`)
      .set('X-Relaybird-Key', 'pk_live_rotatedKey0123456789ab')
      .send(body);

    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toMatchObject({ code: 'VISITOR_SESSION_INVALID' });
    expect(foreign.status).toBe(403);
    expect(foreign.body).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    expect(rotated.status).toBe(404);
    expect(rotated.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    expect(await chat.storedMessages()).toEqual([]);
  });
});
