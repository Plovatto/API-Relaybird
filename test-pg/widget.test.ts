import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { VISITOR_LIMITS } from '../src/config/widget.js';
import { citations, messages, visitors } from '../src/database/schema/index.js';
import type { WidgetConversationResponse } from '../src/modules/conversations/widget-messages.model.js';
import type { VisitorMessage } from '../src/sockets/visitor-contracts.js';
import { insertKnowledge, type KnowledgeEntry } from '../test/helpers/assistant-knowledge.js';
import { webOrigin } from '../test/helpers/build-app.js';
import { documentsPath } from '../test/helpers/document-requests.js';
import { collect, emitWithAck } from '../test/helpers/socket-harness.js';
import { pause, waitUntil } from '../test/helpers/waiting.js';
import { buildMessage } from '../test/helpers/widget-rows.js';
import { useWidget, WIDGET_TIMEOUT_MS } from './helpers/widget-harness.js';

const DELIVERY_QUESTION = 'Delivery takes three business days.';
const DELIVERY_KNOWLEDGE: KnowledgeEntry = {
  title: 'Delivery policy',
  content: DELIVERY_QUESTION,
  sourceUrl: 'https://shop.example/delivery',
};
const REFUND_KNOWLEDGE: KnowledgeEntry = {
  title: 'Refund policy',
  content: 'Refunds are issued within fourteen days after the returned parcel arrives.',
};
const INTERNAL_NOTE = 'Internal note: the customer is a repeat complainer.';
const AGENT_REPLY = 'We are looking into it.';
const MAX_LENGTH = VISITOR_LIMITS.messageMaxLength;

const open = useWidget();

interface SocketAck {
  ok: boolean;
  code?: string;
  message?: VisitorMessage;
}

const sendPayload = (content: string, clientId: string = uuidv7()) => ({ content, clientId });

const onlyOne = <T>(rows: T[]): T => {
  const [row] = rows;
  if (rows.length !== 1 || row === undefined) throw new Error('expected exactly one row');
  return row;
};

describe('widget integration on Postgres', { timeout: WIDGET_TIMEOUT_MS }, () => {
  it('RN-16 a closed conversation receives no messages and the next message opens a new one', async () => {
    const widget = await open();
    const visitor = await widget.seedVisitor({}, [DELIVERY_KNOWLEDGE]);
    const first = await widget.send(visitor, DELIVERY_QUESTION);
    const firstId = first.message.conversationId;

    const closed = await widget.act(visitor, 'close');
    const closedAgain = await widget.act(visitor, 'close');
    const frozen = (await widget.storedMessages(visitor.organizationId)).filter(
      (row) => row.conversationId === firstId,
    );
    const second = await widget.send(visitor, DELIVERY_QUESTION);
    const client = await widget.connected(visitor);
    const done = collect(client, 'message:done');
    const ack = (await emitWithAck(
      client,
      'message:send',
      sendPayload(DELIVERY_QUESTION),
    )) as SocketAck;
    await waitUntil(() => done.length === 1);

    expect(closed.status).toBe(200);
    expect(closedAgain.status).toBe(409);
    expect(closedAgain.body).toMatchObject({ code: 'CONVERSATION_CLOSED' });
    expect(second.message.conversationId).not.toBe(firstId);
    expect(ack.message?.conversationId).toBe(second.message.conversationId);
    const stored = await widget.storedMessages(visitor.organizationId);
    expect(stored.filter((row) => row.conversationId === firstId)).toHaveLength(frozen.length);
    expect(
      stored.filter((row) => row.conversationId === firstId).map((row) => row.content),
    ).toContain('closed_by_visitor');
    const conversations = await widget.storedConversations(visitor.organizationId);
    expect(conversations.map((row) => row.status).sort()).toEqual(['ai', 'closed']);
    expect(await widget.openConversation(visitor)).toMatchObject({
      conversation: { id: second.message.conversationId, status: 'ai' },
    });
  });

  it('RN-17 an internal note never reaches the visitor socket or the widget API', async () => {
    const widget = await open();
    const visitor = await widget.seedVisitor({}, [DELIVERY_KNOWLEDGE]);
    const first = await widget.send(visitor, DELIVERY_QUESTION);
    const { conversationId } = first.message;
    await widget.db.insert(messages).values([
      buildMessage(visitor.organizationId, conversationId, {
        authorType: 'agent',
        content: INTERNAL_NOTE,
        isInternalNote: true,
      }),
      buildMessage(visitor.organizationId, conversationId, {
        authorType: 'agent',
        content: AGENT_REPLY,
      }),
    ]);
    const client = await widget.connected(visitor);
    const received: unknown[] = [];
    client.onAny((event: string, payload: unknown) => {
      received.push({ event, payload });
    });
    const done = collect(client, 'message:done');

    const ack = (await emitWithAck(
      client,
      'message:send',
      sendPayload(DELIVERY_QUESTION),
    )) as SocketAck;
    await waitUntil(() => done.length === 1);
    await pause(100);
    const read = await widget.readConversation(visitor);
    const rest = await widget.sendMessage(visitor, DELIVERY_QUESTION);

    const notes = (await widget.storedMessages(visitor.organizationId)).filter(
      (row) => row.isInternalNote,
    );
    expect(notes.map((row) => row.content)).toEqual([INTERNAL_NOTE]);
    expect(ack.ok).toBe(true);
    expect(read.status).toBe(200);
    expect(
      (read.body as WidgetConversationResponse).conversation?.messages.map((row) => row.content),
    ).toContain(AGENT_REPLY);
    for (const exposed of [read.body, rest.body, received]) {
      expect(JSON.stringify(exposed)).not.toContain(INTERNAL_NOTE);
    }
  });

  it("RN-18 visitor A cannot read visitor B's conversation through REST or socket", async () => {
    const widget = await open();
    const visitorA = await widget.seedVisitor({}, [DELIVERY_KNOWLEDGE]);
    const visitorB = await widget.addVisitor(visitorA);
    const clientA = await widget.connected(visitorA);
    const clientB = await widget.connected(visitorB);
    const leaked = ['message:new', 'message:delta', 'message:done', 'typing'].map((event) =>
      collect(clientA, event),
    );
    const doneB = collect(clientB, 'message:done');

    const fromB = await widget.send(visitorB, DELIVERY_QUESTION);
    const ackB = (await emitWithAck(
      clientB,
      'message:send',
      sendPayload(DELIVERY_QUESTION),
    )) as SocketAck;
    await waitUntil(() => doneB.length === 2);
    await pause(150);
    const messageIdOfB = fromB.answer?.id;
    const ratedByB = await widget.act(visitorB, 'feedback', {
      messageId: messageIdOfB,
      value: 'helpful',
    });
    const ratedByA = await widget.act(visitorA, 'feedback', {
      messageId: messageIdOfB,
      value: 'helpful',
    });
    const closedByA = await widget.act(visitorA, 'close');
    const readByA = await widget.readConversation(visitorA);
    const leakedBeforeA = leaked.flat();
    const fromA = await widget.send(visitorA, DELIVERY_QUESTION);
    const readByAAfter = (await widget.openConversation(visitorA)).conversation;

    expect(leakedBeforeA).toEqual([]);
    expect(ackB.ok).toBe(true);
    expect(ratedByB.status).toBe(200);
    expect(ratedByA.status).toBe(404);
    expect(ratedByA.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(closedByA.status).toBe(409);
    expect(readByA.body).toEqual({ conversation: null });
    expect(fromA.message.conversationId).not.toBe(fromB.message.conversationId);
    expect(readByAAfter?.id).toBe(fromA.message.conversationId);
    expect(readByAAfter?.messages.map((row) => row.id)).not.toContain(fromB.message.id);
    expect(readByAAfter?.messages.map((row) => row.id)).not.toContain(messageIdOfB);
  });

  it('RN-19 a rotated key stops config, sessions, REST and sockets at once', async () => {
    const widget = await open();
    const owner = await widget.registerOrganization();
    const oldKey = owner.publicKey;
    const credentials = { token: owner.token, publicKey: oldKey };
    const client = await widget.connected(credentials);
    const configAt = (key: string) => request(widget.app).get(`/api/widget/${key}/config`);
    const sessionAt = (key: string) =>
      request(widget.app)
        .post('/api/widget/sessions')
        .set('Origin', webOrigin)
        .send({ publicKey: key, locale: 'en' });
    expect((await configAt(oldKey)).status).toBe(200);

    const newKey = await widget.rotateKey(owner.organizationId, owner.cookie);

    await waitUntil(() => !client.connected);
    expect(newKey).not.toBe(oldKey);
    const config = await configAt(oldKey);
    const session = await sessionAt(oldKey);
    const rest = await widget.sendMessage(credentials, DELIVERY_QUESTION);
    const read = await widget.readConversation(credentials);
    for (const response of [config, session, rest, read]) {
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    }
    expect(await widget.server.settle(widget.server.connectVisitor(credentials))).toBe(
      'WIDGET_DISABLED',
    );
    const fresh = { token: owner.token, publicKey: newKey };
    expect((await configAt(newKey)).status).toBe(200);
    expect((await sessionAt(newKey)).status).toBe(201);
    expect((await widget.readConversation(fresh)).status).toBe(200);
    expect(await widget.server.settle(widget.server.connectVisitor(fresh))).toBe('connected');
  });

  it('RN-26 visitor message length is enforced on REST and socket', async () => {
    const widget = await open();
    const visitor = await widget.seedVisitor();
    const client = await widget.connected(visitor);
    const done = collect(client, 'message:done');
    const exact = 'a'.repeat(MAX_LENGTH);
    const tooLong = 'a'.repeat(MAX_LENGTH + 1);

    const restTooLong = await widget.sendMessage(visitor, tooLong);
    const restBlank = await widget.sendMessage(visitor, '   ');
    const restExact = await widget.sendMessage(visitor, exact);
    const socketTooLong = await emitWithAck(client, 'message:send', sendPayload(tooLong));
    const socketBlank = await emitWithAck(client, 'message:send', sendPayload('   '));
    const socketExact = (await emitWithAck(
      client,
      'message:send',
      sendPayload(exact),
    )) as SocketAck;
    await waitUntil(() => done.length === 2);

    expect(restTooLong.status).toBe(400);
    expect(restTooLong.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(restBlank.status).toBe(400);
    expect(restExact.status).toBe(200);
    expect(socketTooLong).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
    expect(socketBlank).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
    expect(socketExact.ok).toBe(true);
    const stored = (await widget.storedMessages(visitor.organizationId)).filter(
      (row) => row.authorType === 'visitor',
    );
    expect(stored.map((row) => row.content)).toEqual([exact, exact]);
  });

  it('RN-27 contact without consent stores nothing', async () => {
    const widget = await open();
    const visitor = await widget.seedVisitor({}, [DELIVERY_KNOWLEDGE]);
    await widget.send(visitor, DELIVERY_QUESTION);
    expect((await widget.act(visitor, 'handoff', { reason: 'visitor_request' })).status).toBe(200);
    const contact = { name: 'Maria Silva', email: 'Maria@Example.com' };
    const storedVisitor = async () =>
      onlyOne(await widget.db.select().from(visitors).where(eq(visitors.id, visitor.row.id)));

    const refused = await widget.act(visitor, 'contact', { ...contact, consent: false });
    const missing = await widget.act(visitor, 'contact', contact);

    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(await storedVisitor()).toMatchObject({ name: null, email: null, consentAt: null });

    const accepted = await widget.act(visitor, 'contact', { ...contact, consent: true });

    expect(accepted.status).toBe(200);
    expect(await storedVisitor()).toMatchObject({
      name: 'Maria Silva',
      email: 'maria@example.com',
    });
    expect((await storedVisitor()).consentAt).toBeInstanceOf(Date);
  });

  it("SEG-01 a visitor token of organization A never reaches organization B's data", async () => {
    const widget = await open();
    const orgA = await widget.seedVisitor({}, [DELIVERY_KNOWLEDGE]);
    const orgB = await widget.seedVisitor({}, [DELIVERY_KNOWLEDGE]);
    await widget.send(orgB, DELIVERY_QUESTION);
    const idsOfB = async () =>
      (await widget.storedMessages(orgB.organizationId)).map((row) => row.id).sort();
    const before = await idsOfB();
    const aOnB = { token: orgA.token, publicKey: orgB.publicKey };
    const bOnA = { token: orgB.token, publicKey: orgA.publicKey };

    const responses = [
      await widget.readConversation(aOnB),
      await widget.sendMessage(aOnB, DELIVERY_QUESTION),
      await widget.act(aOnB, 'close'),
      await widget.readConversation(bOnA),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'WIDGET_DISABLED' });
    }
    expect(await widget.server.settle(widget.server.connectVisitor(aOnB))).toBe('WIDGET_DISABLED');
    expect(await widget.server.settle(widget.server.connectVisitor(bOnA))).toBe('WIDGET_DISABLED');
    const staffRoute = await request(widget.app)
      .get(`/api/orgs/${orgB.organizationId}/documents`)
      .set('Origin', webOrigin)
      .set('Authorization', `Bearer ${orgA.token}`);
    expect(staffRoute.status).toBe(401);
    expect(await idsOfB()).toEqual(before);
    expect(await widget.storedMessages(orgA.organizationId)).toEqual([]);
  });

  it('the same clientId sent at once over sockets and REST stores one message and one answer', async () => {
    const widget = await open();
    const visitor = await widget.seedVisitor({}, [DELIVERY_KNOWLEDGE]);
    const first = await widget.connected(visitor);
    const second = await widget.connected(visitor);
    const done = collect(first, 'message:done');
    const payload = sendPayload(DELIVERY_QUESTION, 'duplicate-client-id');

    const [fromFirst, fromSecond, fromRest] = await Promise.all([
      emitWithAck(first, 'message:send', payload) as Promise<SocketAck>,
      emitWithAck(second, 'message:send', payload) as Promise<SocketAck>,
      widget.sendMessage(visitor, payload.content, payload.clientId),
    ]);
    await waitUntil(() => done.length >= 1);
    await pause(250);

    const restBody = fromRest.body as { message: VisitorMessage };
    expect(fromRest.status).toBe(200);
    expect(fromFirst.ok).toBe(true);
    expect(fromFirst.message?.id).toBe(fromSecond.message?.id);
    expect(restBody.message.id).toBe(fromFirst.message?.id);
    expect(done).toHaveLength(1);
    const stored = await widget.storedMessages(visitor.organizationId);
    expect(stored.filter((row) => row.authorType === 'visitor')).toHaveLength(1);
    expect(stored.filter((row) => row.authorType === 'ai')).toHaveLength(1);
    expect(await widget.storedConversations(visitor.organizationId)).toHaveLength(1);
  });

  it('RF-DOC-13 citation counts match the stored citations', async () => {
    const widget = await open();
    const owner = await widget.registerOrganization();
    const cited = await insertKnowledge(widget.db, owner.organizationId, DELIVERY_KNOWLEDGE);
    const unused = await insertKnowledge(widget.db, owner.organizationId, REFUND_KNOWLEDGE);
    await widget.send(owner, DELIVERY_QUESTION);
    await widget.send(owner, DELIVERY_QUESTION);

    const response = await request(widget.app)
      .get(documentsPath(owner))
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie);

    const items = (response.body as { items: { id: string; citationCount: number }[] }).items;
    const stored = await widget.db
      .select()
      .from(citations)
      .where(eq(citations.organizationId, owner.organizationId));
    const storedFor = (documentId: string) =>
      stored.filter((row) => row.documentId === documentId).length;
    expect(response.status).toBe(200);
    expect(storedFor(cited.document.id)).toBeGreaterThanOrEqual(2);
    expect(items.find((item) => item.id === cited.document.id)).toMatchObject({
      citationCount: storedFor(cited.document.id),
    });
    expect(items.find((item) => item.id === unused.document.id)).toMatchObject({
      citationCount: 0,
    });
  });
});
