import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it, vi } from 'vitest';
import { ASSISTANT_DEFAULTS } from '../../../src/config/assistant.js';
import { createLogger } from '../../../src/config/logger.js';
import {
  citations,
  conversations,
  messages,
  usageCounters,
} from '../../../src/database/schema/index.js';
import { getUsage } from '../../../src/modules/assistant/quota.js';
import {
  createConversationsService,
  type ConversationsService,
} from '../../../src/modules/conversations/conversations.service.js';
import { createVisitorMessageLimits } from '../../../src/modules/conversations/visitor-message-limits.js';
import { createVisitorMessagesService } from '../../../src/modules/conversations/visitor-messages.service.js';
import type { AnswerRequest, AnswerResult } from '../../../src/modules/assistant/answer-engine.js';
import { sharedDb } from '../../fixtures/app.js';
import { buildUsageCounter } from '../../helpers/assistant-rows.js';
import { captureLines } from '../../helpers/log-capture.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { pause, waitUntil } from '../../helpers/waiting.js';
import { seedVisitorSession } from '../../helpers/widget-public-rows.js';
import { buildConversation, buildMessage } from '../../helpers/widget-rows.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');
const BEFORE = new Date('2026-06-01T09:00:00.000Z').getTime();

const answerResult = (overrides: Partial<AnswerResult> = {}): AnswerResult => ({
  outcome: 'answered',
  answer: 'Done.',
  handoff: false,
  standaloneQuestion: 'question',
  chunks: [],
  citations: [],
  threshold: 0.65,
  timings: { rewriteMs: 0, searchMs: 0, generationMs: 0, totalMs: 5 },
  model: null,
  tokensIn: 3,
  tokensOut: 4,
  ...overrides,
});

const deferred = () => {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
};

const closeConversation = (conversationId: string) =>
  sharedDb()
    .update(conversations)
    .set({ status: 'closed', closedAt: NOW, closedBy: 'visitor' })
    .where(eq(conversations.id, conversationId));

const setup = async (
  answer: (request: AnswerRequest) => Promise<AnswerResult> = () => Promise.resolve(answerResult()),
  adjust: (service: ConversationsService) => ConversationsService = (service) => service,
) => {
  const db = sharedDb();
  const seed = await seedVisitorSession(db, NOW, { locale: 'en' });
  const spy = createRealtimeSpy();
  const engine = { answer: vi.fn(answer) };
  const capture = captureLines();
  const service = createVisitorMessagesService({
    db,
    clock: () => NOW,
    logger: createLogger({ level: 'debug', destination: capture.destination }),
    engine,
    conversations: adjust(createConversationsService({ clock: () => NOW })),
    realtime: spy.realtime,
    limits: createVisitorMessageLimits({ db, clock: () => NOW }),
  });
  const visitor = {
    visitorId: seed.row.id,
    organizationId: seed.organizationId,
    locale: 'en' as const,
  };
  const send = (content: string, clientId: string = uuidv7()) =>
    service.submit({ visitor, address: '203.0.113.9', content, clientId });
  const conversationRow = buildConversation(seed.organizationId, seed.row.id);
  const openConversation = () => db.insert(conversations).values(conversationRow);
  const rows = (conversationId: string) =>
    db.select().from(messages).where(eq(messages.conversationId, conversationId));
  return {
    db,
    seed,
    spy,
    engine,
    service,
    capture,
    visitor,
    send,
    conversationRow,
    openConversation,
    rows,
  };
};

describe('visitor messages service', () => {
  it('history sent to the engine is the last 6 final visitor and AI messages', async () => {
    const chat = await setup();
    await chat.openConversation();
    const { organizationId } = chat.seed;
    const conversationId = chat.conversationRow.id;
    const timeline = [
      { authorType: 'visitor', content: 'v1' },
      { authorType: 'ai', content: 'a1' },
      { authorType: 'visitor', content: 'v2' },
      { authorType: 'ai', content: 'a2' },
      { authorType: 'visitor', content: 'v3' },
      { authorType: 'ai', content: 'a3' },
      { authorType: 'agent', content: 'agent words' },
      { authorType: 'ai', content: 'half written', status: 'streaming' },
      { authorType: 'agent', content: 'private note', isInternalNote: true },
      { authorType: 'system', content: 'handoff_requested' },
      { authorType: 'visitor', content: 'v4' },
      { authorType: 'ai', content: 'a4' },
    ] as const;
    await chat.db.insert(messages).values(
      timeline.map((entry, index) =>
        buildMessage(organizationId, conversationId, {
          ...entry,
          createdAt: new Date(BEFORE + index * 1000),
        }),
      ),
    );

    const sent = await chat.send('the new question');
    await sent.reply;

    const [request] = chat.engine.answer.mock.calls[0] ?? [];
    expect(request).toMatchObject({
      organizationId,
      question: 'the new question',
      locale: 'en',
      useCache: true,
      history: [
        { role: 'user', content: 'v2' },
        { role: 'assistant', content: 'a2' },
        { role: 'user', content: 'v3' },
        { role: 'assistant', content: 'a3' },
        { role: 'user', content: 'v4' },
        { role: 'assistant', content: 'a4' },
      ],
    });
    expect(JSON.stringify(request?.history)).not.toContain('private note');
  });

  it('answers queue in order within a conversation', async () => {
    const gates = [deferred(), deferred()];
    const chat = await setup(async (request) => {
      await gates[request.question === 'first' ? 0 : 1]?.promise;
      return answerResult({ answer: `answer to ${request.question}` });
    });

    const first = await chat.send('first');
    await waitUntil(() => chat.engine.answer.mock.calls.length === 1);
    const second = await chat.send('second');
    gates[1]?.release();
    await pause(80);

    expect(chat.engine.answer).toHaveBeenCalledTimes(1);

    gates[0]?.release();
    const [firstReply, secondReply] = await Promise.all([first.reply, second.reply]);

    expect(chat.engine.answer.mock.calls.map(([request]) => request.question)).toEqual([
      'first',
      'second',
    ]);
    expect(chat.engine.answer.mock.calls[1]?.[0].history).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'answer to first' },
    ]);
    expect(firstReply.answer?.content).toBe('answer to first');
    expect(secondReply.answer?.content).toBe('answer to second');
    const stored = await chat.rows(first.message.conversationId);
    expect(stored.map((row) => row.content)).toEqual([
      'first',
      'answer to first',
      'second',
      'answer to second',
    ]);
  });

  it('a queued answer is skipped when the conversation closed meanwhile', async () => {
    const gate = deferred();
    const chat = await setup(async () => {
      await gate.promise;
      return answerResult();
    });

    const first = await chat.send('first');
    await waitUntil(() => chat.engine.answer.mock.calls.length === 1);
    const second = await chat.send('second');
    await closeConversation(first.message.conversationId);
    gate.release();

    expect(await second.reply).toEqual({ answer: null, status: 'closed' });
    expect(chat.engine.answer).toHaveBeenCalledTimes(1);
    await first.reply;
  });

  it('RN-16 an answer that finishes after the conversation closed is dropped without message:done', async () => {
    const gate = deferred();
    const chat = await setup(async () => {
      await gate.promise;
      return answerResult({ answer: 'too late' });
    });

    const sent = await chat.send('hello');
    await waitUntil(() => chat.engine.answer.mock.calls.length === 1);
    await closeConversation(sent.message.conversationId);
    gate.release();

    expect(await sent.reply).toEqual({ answer: null, status: 'closed' });
    const stored = await chat.rows(sent.message.conversationId);
    expect(stored.map((row) => row.authorType)).toEqual(['visitor']);
    expect(chat.spy.visitorEventsOf(chat.seed.row.id, 'message:done')).toEqual([]);
    expect(chat.spy.visitorEventsOf(chat.seed.row.id, 'typing')).toEqual([
      { isTyping: true, by: 'ai' },
      { isTyping: false, by: 'ai' },
    ]);
  });

  it('RN-16 a conversation closed between the lookup and the insert sends the message to a new conversation', async () => {
    let closeOnLookup = true;
    const chat = await setup(undefined, (service) => ({
      ...service,
      findOpen: async (db, organizationId, visitorId) => {
        const found = await service.findOpen(db, organizationId, visitorId);
        if (found && closeOnLookup) {
          closeOnLookup = false;
          await closeConversation(found.id);
        }
        return found;
      },
    }));
    await chat.openConversation();

    const sent = await chat.send('hello');
    const reply = await sent.reply;

    expect(sent.message.conversationId).not.toBe(chat.conversationRow.id);
    expect(await chat.rows(chat.conversationRow.id)).toEqual([]);
    const stored = await chat.rows(sent.message.conversationId);
    expect(stored.map((row) => row.authorType)).toEqual(['visitor', 'ai']);
    expect(reply).toMatchObject({ status: 'ai', answer: { content: 'Done.' } });
  });

  it('RN-14 an answer that finishes after a handoff to waiting is dropped', async () => {
    const gate = deferred();
    const chat = await setup(async () => {
      await gate.promise;
      return answerResult();
    });

    const sent = await chat.send('hello');
    await waitUntil(() => chat.engine.answer.mock.calls.length === 1);
    await chat.db
      .update(conversations)
      .set({ status: 'waiting', handoffReason: 'visitor_request', handoffAt: NOW })
      .where(eq(conversations.id, sent.message.conversationId));
    gate.release();

    expect(await sent.reply).toEqual({ answer: null, status: 'waiting' });
    const stored = await chat.rows(sent.message.conversationId);
    expect(stored.map((row) => row.authorType)).toEqual(['visitor']);
    expect(chat.spy.visitorEventsOf(chat.seed.row.id, 'message:done')).toEqual([]);
  });

  it('RN-13 a failed escalation after the answer keeps the final message and logs only the error name', async () => {
    const chat = await setup(
      () => Promise.resolve(answerResult({ outcome: 'quota_exceeded', answer: 'fallback text' })),
      (service) => ({
        ...service,
        transition: () => Promise.reject(new RangeError('connection lost to 10.0.0.5')),
      }),
    );

    const sent = await chat.send('hello');
    const reply = await sent.reply;

    expect(reply).toMatchObject({ status: 'ai', answer: { content: 'fallback text' } });
    const stored = await chat.rows(sent.message.conversationId);
    expect(stored.map(({ authorType, status }) => [authorType, status])).toEqual([
      ['visitor', 'final'],
      ['ai', 'final'],
    ]);
    expect(chat.spy.visitorEventsOf(chat.seed.row.id, 'message:done')).toEqual([reply.answer]);
    expect(chat.spy.visitorEventsOf(chat.seed.row.id, 'conversation:status')).toEqual([]);
    expect(chat.capture.raw()).toContain('visitor conversation escalation failed');
    expect(chat.capture.raw()).toContain('RangeError');
    expect(chat.capture.raw()).not.toContain('10.0.0.5');
  });

  it('a handoff request that loses the race to a close stores no system message', async () => {
    const chat = await setup(async (request) => {
      await sharedDb()
        .update(conversations)
        .set({ status: 'closed', closedAt: NOW, closedBy: 'visitor' })
        .where(eq(conversations.organizationId, request.organizationId));
      return answerResult({ outcome: 'handoff_requested', answer: '' });
    });

    const sent = await chat.send('a human please');
    await sent.reply;

    const stored = await chat.rows(sent.message.conversationId);
    expect(stored.map((row) => row.authorType)).toEqual(['visitor']);
    expect(chat.spy.visitorEventsOf(chat.seed.row.id, 'conversation:status')).toEqual([]);
  });

  it('RN-17 a note in the conversation never reaches the visitor events', async () => {
    const chat = await setup();
    await chat.openConversation();
    await chat.db.insert(messages).values(
      buildMessage(chat.seed.organizationId, chat.conversationRow.id, {
        authorType: 'agent',
        isInternalNote: true,
        content: 'private note about the refund',
        createdAt: new Date(BEFORE),
      }),
    );

    const sent = await chat.send('hello');
    const reply = await sent.reply;

    expect(JSON.stringify(reply)).not.toContain('private note');
    expect(JSON.stringify(chat.spy.visitorEvents)).not.toContain('private note');
  });

  it('RN-13 an engine failure after deltas sends the fallback in message:done over the socket', async () => {
    const chat = await setup((request) => {
      request.onDelta?.('Partial ');
      return Promise.reject(new TypeError('engine failure near 10.0.0.5'));
    });
    const events = (event: string) => chat.spy.visitorEventsOf(chat.seed.row.id, event);

    const acked = await chat.service.handleSocketMessage({
      visitor: chat.visitor,
      address: '203.0.113.9',
      message: { content: 'hello', clientId: 'socket-failure' },
    });
    await waitUntil(() => events('message:done').length === 1);

    if (!acked.ok) throw new Error('expected the message to be acked');
    const { conversationId } = acked.message;
    const [done] = events('message:done');
    expect(done).toMatchObject({
      authorType: 'ai',
      status: 'final',
      content: ASSISTANT_DEFAULTS.fallback.en,
      canRate: false,
      citations: [],
    });
    const { id } = done as { id: string };
    expect(events('message:delta')).toEqual([{ messageId: id, text: 'Partial ' }]);
    expect(events('conversation:status')).toEqual([{ status: 'waiting' }]);
    expect(
      await chat.db.select().from(conversations).where(eq(conversations.id, conversationId)),
    ).toMatchObject([{ status: 'waiting', handoffReason: 'ai_unavailable' }]);
    const stored = await chat.rows(conversationId);
    expect(stored.map(({ authorType, status, outcome }) => [authorType, status, outcome])).toEqual([
      ['visitor', 'final', null],
      ['ai', 'final', 'ai_unavailable'],
      ['system', 'final', null],
    ]);
    expect(events('typing')).toEqual([
      { isTyping: true, by: 'ai' },
      { isTyping: false, by: 'ai' },
    ]);
    expect(chat.capture.raw()).toContain('visitor answer failed');
    expect(chat.capture.raw()).toContain('TypeError');
    expect(chat.capture.raw()).not.toContain('10.0.0.5');
  });

  it('RN-12 an answered result that fails to settle is refunded and replaced by the fallback', async () => {
    const chat = await setup(() =>
      Promise.resolve(
        answerResult({
          citations: [
            {
              ordinal: Number.NaN,
              chunkId: uuidv7(),
              documentId: uuidv7(),
              title: 'Delivery policy',
              sourceUrl: null,
              snippet: 'Three days',
              score: 0.9,
            },
          ],
        }),
      ),
    );
    await chat.db
      .insert(usageCounters)
      .values(buildUsageCounter(chat.seed.organizationId, { period: '2026-06', aiMessages: 1 }));

    const sent = await chat.send('hello');
    const reply = await sent.reply;

    expect(reply.answer).toMatchObject({ content: ASSISTANT_DEFAULTS.fallback.en, canRate: false });
    expect((await getUsage(chat.db, chat.seed.organizationId, NOW)).used).toBe(0);
    const stored = await chat.rows(sent.message.conversationId);
    expect(stored.map(({ status, outcome }) => [status, outcome])).toEqual([
      ['final', null],
      ['final', 'ai_unavailable'],
      ['final', null],
    ]);
    expect(
      await chat.db
        .select()
        .from(citations)
        .where(eq(citations.organizationId, chat.seed.organizationId)),
    ).toEqual([]);
  });

  it('the socket handler acks the stored message', async () => {
    const chat = await setup();

    const acked = await chat.service.handleSocketMessage({
      visitor: chat.visitor,
      address: '203.0.113.9',
      message: { content: 'Hi', clientId: 'socket-1' },
    });

    expect(acked).toMatchObject({ ok: true, message: { content: 'Hi', authorType: 'visitor' } });
  });

  it('SEG-11 the socket handler acks RATE_LIMITED with retryAfterSeconds above the daily limit', async () => {
    const chat = await setup();
    await chat.openConversation();
    await chat.db.insert(messages).values(
      Array.from({ length: 100 }, () =>
        buildMessage(chat.seed.organizationId, chat.conversationRow.id, {
          createdAt: new Date(BEFORE),
        }),
      ),
    );

    const acked = await chat.service.handleSocketMessage({
      visitor: chat.visitor,
      address: '203.0.113.9',
      message: { content: 'Hi', clientId: 'socket-2' },
    });

    expect(acked).toEqual({ ok: false, code: 'RATE_LIMITED', retryAfterSeconds: 14 * 60 * 60 });
  });
});
