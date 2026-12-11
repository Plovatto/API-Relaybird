import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  conversations,
  memberships,
  usageCounters,
  users,
} from '../../../src/database/schema/index.js';
import { buildUsageCounter } from '../../helpers/assistant-rows.js';
import { buildMembership, buildUser } from '../../helpers/identity-rows.js';
import {
  DELIVERY_ANSWER_TEXT,
  DELIVERY_KNOWLEDGE,
  setupVisitorChat,
} from '../../helpers/visitor-chat.js';

const HANDOFF_ON = { handoffEnabled: true };
const CONTACT = { name: 'Maria Silva', email: 'maria@example.com', consent: true };

type Chat = Awaited<ReturnType<typeof setupVisitorChat>>;

const seedAgent = async (chat: Chat): Promise<string> => {
  const user = buildUser({ name: 'Ana Souza' });
  await chat.db.insert(users).values(user);
  const membership = buildMembership(chat.organizationId, user.id, 'agent');
  await chat.db.insert(memberships).values(membership);
  return membership.id;
};

const upserts = (chat: Chat) =>
  chat.spy.publishedTo(chat.organizationId).filter(({ event }) => event === 'conversation:upsert');

describe('visitor changes published to staff', () => {
  it('RF-HUM-01 a new visitor conversation is published to the organization room as created', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const { body } = await chat.reply(DELIVERY_ANSWER_TEXT);

    const { conversationId } = body.message;
    expect(upserts(chat)[0]).toMatchObject({
      organizationId: chat.organizationId,
      payload: {
        id: conversationId,
        change: 'created',
        status: 'ai',
        visitor: { id: chat.visitorId },
        lastMessage: { authorType: 'visitor', preview: DELIVERY_ANSWER_TEXT },
      },
    });
    expect(chat.spy.conversationEventsOf(conversationId, 'message:new')[0]).toMatchObject({
      conversationId,
      authorType: 'visitor',
      content: DELIVERY_ANSWER_TEXT,
      author: null,
      isInternalNote: false,
    });
  });

  it.each(['waiting', 'assigned'] as const)(
    'a visitor message in %s reaches the conversation room and updates the preview',
    async (status) => {
      const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
      const open = await chat.seedConversation(
        status === 'waiting' ? { status } : { status, assignedTo: await seedAgent(chat) },
      );

      await chat.reply('Still there?');

      expect(chat.spy.conversationEventsOf(open.id, 'message:new')).toMatchObject([
        { conversationId: open.id, authorType: 'visitor', content: 'Still there?' },
      ]);
      expect(upserts(chat)).toMatchObject([
        {
          payload: {
            id: open.id,
            change: 'message',
            status,
            lastMessage: { authorType: 'visitor', preview: 'Still there?' },
          },
        },
      ]);
    },
  );

  it('AI deltas reach the conversation room with conversationId and the final message carries documentId and score', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE] });

    const { body } = await chat.reply(DELIVERY_ANSWER_TEXT);

    const { conversationId } = body.message;
    const answerId = body.answer?.id;
    const deltas = chat.spy.conversationEventsOf(conversationId, 'message:delta');
    expect(deltas.length).toBeGreaterThan(0);
    for (const delta of deltas) {
      expect(delta).toMatchObject({ conversationId, messageId: answerId });
    }
    const finals = chat.spy
      .conversationEventsOf(conversationId, 'message:new')
      .filter((payload) => (payload as { authorType: string }).authorType === 'ai');
    expect(finals).toMatchObject([
      {
        id: answerId,
        status: 'final',
        citations: [{ ordinal: 1, documentTitle: 'Delivery policy' }],
      },
    ]);
    const [staffCitation] = (
      finals[0] as { citations: { documentId: string | null; score: number }[] }
    ).citations;
    expect(typeof staffCitation?.documentId).toBe('string');
    expect(typeof staffCitation?.score).toBe('number');
    expect(Object.keys(body.answer?.citations[0] ?? {}).sort()).toEqual([
      'documentTitle',
      'ordinal',
      'snippet',
      'sourceUrl',
    ]);
  });

  it('RF-HUM-06 a quota escalation stores queued_automatically and publishes queued', async () => {
    const chat = await setupVisitorChat({
      assistant: HANDOFF_ON,
      knowledge: [DELIVERY_KNOWLEDGE],
    });
    await chat.db
      .insert(usageCounters)
      .values(buildUsageCounter(chat.organizationId, { period: '2026-06', aiMessages: 100 }));

    const { body } = await chat.reply(DELIVERY_ANSWER_TEXT);

    expect(body.status).toBe('waiting');
    expect(await chat.storedMessages(body.message.conversationId)).toMatchObject([
      { authorType: 'visitor' },
      { authorType: 'ai', outcome: 'quota_exceeded' },
      { authorType: 'system', content: 'queued_automatically' },
    ]);
    expect(chat.spy.conversationEventsOf(body.message.conversationId, 'message:new')).toMatchObject(
      [{ authorType: 'visitor' }, { authorType: 'ai' }, { content: 'queued_automatically' }],
    );
    expect(upserts(chat).at(-1)).toMatchObject({
      payload: { change: 'queued', status: 'waiting', handoffReason: 'quota' },
    });
  });

  it('a handoff publishes queued', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const open = await chat.seedConversation();

    await chat.act('handoff');

    expect(chat.spy.conversationEventsOf(open.id, 'message:new')).toMatchObject([
      { authorType: 'system', content: 'handoff_requested' },
    ]);
    expect(upserts(chat)).toMatchObject([
      { payload: { id: open.id, change: 'queued', status: 'waiting' } },
    ]);
  });

  it('a contact publishes contact with hasContact true', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const open = await chat.seedConversation({ status: 'waiting' });

    await chat.act('contact', CONTACT);

    expect(upserts(chat)).toMatchObject([
      {
        payload: {
          id: open.id,
          change: 'contact',
          visitor: { name: 'Maria Silva', hasContact: true },
        },
      },
    ]);
    expect(JSON.stringify(upserts(chat))).not.toContain(CONTACT.email);
  });

  it('a visitor close publishes closed', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const open = await chat.seedConversation({ status: 'waiting' });

    await chat.act('close');

    expect(chat.spy.conversationEventsOf(open.id, 'message:new')).toMatchObject([
      { authorType: 'system', content: 'closed_by_visitor' },
    ]);
    expect(upserts(chat)).toMatchObject([
      { payload: { id: open.id, change: 'closed', status: 'closed', closedBy: 'visitor' } },
    ]);
  });

  it('RF-HUM-04 page_url follows the latest pageUrl', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const open = await chat.seedConversation({
      status: 'waiting',
      pageUrl: 'https://shop.example/a',
    });

    await chat.reply('first', { pageUrl: 'https://shop.example/b' });
    await chat.reply('second');
    await chat.reply('third', { pageUrl: 'https://shop.example/c' });

    const [row] = await chat.db.select().from(conversations).where(eq(conversations.id, open.id));
    expect(row?.pageUrl).toBe('https://shop.example/c');
  });

  it('RN-17 a staff payload never reaches a visitor room', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE], assistant: HANDOFF_ON });
    await chat.reply(DELIVERY_ANSWER_TEXT);
    await chat.act('handoff');
    await chat.act('contact', CONTACT);

    const visitorEventNames = new Set(chat.spy.visitorEvents.map(({ event }) => event));

    expect(visitorEventNames).not.toContain('conversation:upsert');
    expect(visitorEventNames).not.toContain('presence:update');
    const serialized = JSON.stringify(chat.spy.visitorEvents);
    expect(serialized).not.toContain('documentId');
    expect(serialized).not.toContain('"score"');
    expect(serialized).not.toContain('hasContact');
  });

  it('RN-18 a visitor change reaches only the rooms of its organization', async () => {
    const chat = await setupVisitorChat({ knowledge: [DELIVERY_KNOWLEDGE], assistant: HANDOFF_ON });
    const other = await setupVisitorChat({ assistant: HANDOFF_ON });

    const { body } = await chat.reply(DELIVERY_ANSWER_TEXT);

    expect(chat.spy.events.length).toBeGreaterThan(0);
    expect(
      chat.spy.events.every(({ organizationId }) => organizationId === chat.organizationId),
    ).toBe(true);
    expect(other.spy.events).toEqual([]);
    expect(other.spy.conversationEventsOf(body.message.conversationId, 'message:new')).toEqual([]);
  });
});
