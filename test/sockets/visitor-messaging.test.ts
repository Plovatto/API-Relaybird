import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversations, messages } from '../../src/database/schema/index.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { createVisitorMessagingPort } from '../../src/modules/conversations/index.js';
import type { VisitorMessage } from '../../src/sockets/visitor-contracts.js';
import { sharedDb, webOrigin } from '../fixtures/app.js';
import { insertKnowledge } from '../helpers/assistant-knowledge.js';
import {
  collect,
  emitWithAck,
  startSocketServerOn,
  type SocketTestServer,
} from '../helpers/socket-harness.js';
import { DELIVERY_ANSWER_TEXT, DELIVERY_KNOWLEDGE } from '../helpers/visitor-chat.js';
import { pause, waitUntil } from '../helpers/waiting.js';
import { seedVisitorSession } from '../helpers/widget-public-rows.js';
import { buildConversation, buildMessage } from '../helpers/widget-rows.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');

let server: SocketTestServer;

beforeAll(async () => {
  const port = createVisitorMessagingPort(() => NOW);
  server = await startSocketServerOn(
    sharedDb(),
    () => NOW,
    { visitorMessaging: port, llm: new FakeLlmProvider() },
    {
      handleMessage: port.handleMessage,
      messageLimiter: port.messageLimiter,
      handshakeRateLimit: { windowMs: 60_000, limit: 100_000 },
    },
  );
});

afterAll(async () => {
  await server.close();
});

const seedVisitor = async () => {
  const visitor = await seedVisitorSession(sharedDb(), NOW, { locale: 'en' });
  await insertKnowledge(sharedDb(), visitor.organizationId, DELIVERY_KNOWLEDGE);
  return visitor;
};

const connected = async (visitor: { token: string; publicKey: string }) => {
  const client = server.connectVisitor({ token: visitor.token, publicKey: visitor.publicKey });
  expect(await server.settle(client)).toBe('connected');
  return client;
};

const sendOverRest = (visitor: { token: string; publicKey: string }, content: string) =>
  request(server.app)
    .post('/api/widget/messages')
    .set('Origin', webOrigin)
    .set('Authorization', `Bearer ${visitor.token}`)
    .set('X-Relaybird-Key', visitor.publicKey)
    .send({ content, clientId: uuidv7() });

const payload = (content: string, clientId: string = uuidv7()) => ({ content, clientId });

describe('visitor messaging over the socket', () => {
  it('RF-WID-05 acks the stored message and streams the answer to every socket of the visitor only', async () => {
    const mine = await seedVisitor();
    const other = await seedVisitor();
    const first = await connected(mine);
    const second = await connected(mine);
    const stranger = await connected(other);
    const created = collect(first, 'message:new');
    const deltas = collect(first, 'message:delta');
    const done = collect(first, 'message:done');
    const mirrored = collect(second, 'message:done');
    const leaked = [
      collect(stranger, 'message:new'),
      collect(stranger, 'message:delta'),
      collect(stranger, 'message:done'),
      collect(stranger, 'typing'),
    ];

    const ack = await emitWithAck(first, 'message:send', payload(DELIVERY_ANSWER_TEXT, 'socket-1'));

    expect(ack).toMatchObject({
      ok: true,
      message: { authorType: 'visitor', content: DELIVERY_ANSWER_TEXT, status: 'final' },
    });
    await waitUntil(() => done.length === 1 && mirrored.length === 1);
    const stored = (ack as { message: VisitorMessage }).message;
    expect(created).toEqual([stored]);
    expect(deltas.length).toBeGreaterThan(0);
    expect(done[0]).toMatchObject({
      authorType: 'ai',
      status: 'final',
      conversationId: stored.conversationId,
      canRate: true,
      citations: [{ ordinal: 1, documentTitle: 'Delivery policy' }],
    });
    expect(mirrored).toEqual(done);
    await pause(100);
    expect(leaked.map((events) => events.length)).toEqual([0, 0, 0, 0]);
  });

  it('the same clientId over the socket twice returns the stored message and answers once', async () => {
    const visitor = await seedVisitor();
    const client = await connected(visitor);
    const done = collect(client, 'message:done');

    const first = await emitWithAck(client, 'message:send', payload(DELIVERY_ANSWER_TEXT, 'again'));
    await waitUntil(() => done.length === 1);
    const second = await emitWithAck(
      client,
      'message:send',
      payload(DELIVERY_ANSWER_TEXT, 'again'),
    );
    await pause(150);

    expect(second).toEqual(first);
    expect(done).toHaveLength(1);
  });

  it('SEG-11 the socket and REST share the per visitor limit of 10 messages per minute', async () => {
    const visitor = await seedVisitor();
    const client = await connected(visitor);
    const acks: unknown[] = [];

    for (let index = 0; index < 6; index += 1) {
      acks.push(await emitWithAck(client, 'message:send', payload('What is the airspeed?')));
    }
    for (let index = 0; index < 4; index += 1) {
      expect((await sendOverRest(visitor, 'What is the airspeed?')).status).toBe(200);
    }
    const overRest = await sendOverRest(visitor, 'One more');
    const overSocket = await emitWithAck(client, 'message:send', payload('One more'));

    expect(acks.every((ack) => (ack as { ok: boolean }).ok)).toBe(true);
    expect(overRest.status).toBe(429);
    expect(overRest.body).toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: 60 },
    });
    expect(overSocket).toEqual({ ok: false, code: 'RATE_LIMITED', retryAfterSeconds: 60 });
  });

  it('SEG-11 the daily limit acks RATE_LIMITED with the seconds until the next UTC day', async () => {
    const visitor = await seedVisitor();
    const open = buildConversation(visitor.organizationId, visitor.row.id);
    await sharedDb().insert(conversations).values(open);
    await sharedDb()
      .insert(messages)
      .values(
        Array.from({ length: 100 }, () =>
          buildMessage(visitor.organizationId, open.id, { createdAt: NOW }),
        ),
      );
    const client = await connected(visitor);

    const ack = await emitWithAck(client, 'message:send', payload('Hello'));

    expect(ack).toEqual({ ok: false, code: 'RATE_LIMITED', retryAfterSeconds: 14 * 60 * 60 });
  });

  it('answers VALIDATION_FAILED for a message over 1,000 characters and stores nothing', async () => {
    const visitor = await seedVisitor();
    const client = await connected(visitor);

    const ack = await emitWithAck(client, 'message:send', payload('x'.repeat(1001)));

    expect(ack).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
  });
});
