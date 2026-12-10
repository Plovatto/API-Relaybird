import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import {
  conversations,
  memberships,
  messages,
  users,
  visitors,
  type NewMessage,
} from '../../../src/database/schema/index.js';
import type { WidgetConversationResponse } from '../../../src/modules/conversations/widget-messages.model.js';
import { createLogger } from '../../../src/config/logger.js';
import { VISITOR_ACTION_RATE_LIMIT } from '../../../src/config/widget.js';
import { widgetPublicMessages } from '../../../src/modules/widget/widget-public.messages.js';
import { buildMembership, buildUser } from '../../helpers/identity-rows.js';
import { captureLines } from '../../helpers/log-capture.js';
import {
  CHAT_NOW,
  DELIVERY_ANSWER_TEXT,
  DELIVERY_KNOWLEDGE,
  secondsAfterChatStart,
  setupVisitorChat,
} from '../../helpers/visitor-chat.js';
import { addVisitorSession } from '../../helpers/widget-public-rows.js';

const HANDOFF_ON = { handoffEnabled: true };
const HANDOFF_OFF = { handoffEnabled: false };

describe('GET /api/widget/conversation', () => {
  it('answers null when the visitor has no open conversation', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation({ status: 'closed', closedAt: CHAT_NOW, closedBy: 'visitor' });

    const response = await chat.readConversation();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ conversation: null });
    expect(response.get('Cache-Control')).toBe('no-store');
  });

  it('returns the open conversation with visitor-safe messages in order', async () => {
    const chat = await setupVisitorChat({
      assistant: HANDOFF_ON,
      knowledge: [DELIVERY_KNOWLEDGE],
    });
    const sent = await chat.reply(DELIVERY_ANSWER_TEXT);

    const response = await chat.readConversation();

    const body = response.body as WidgetConversationResponse;
    expect(response.status).toBe(200);
    expect(body.conversation).toMatchObject({
      id: sent.body.message.conversationId,
      status: 'ai',
      messages: [
        { id: sent.body.message.id, authorType: 'visitor', canRate: false, citations: [] },
        {
          id: sent.body.answer?.id,
          authorType: 'ai',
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
        },
      ],
    });
    expect(body.conversation?.messages[1]).toEqual(sent.body.answer);
  });

  it("RF-AI-10 the conversation returns the visitor's rating on rated answers", async () => {
    const chat = await setupVisitorChat({
      assistant: HANDOFF_ON,
      knowledge: [DELIVERY_KNOWLEDGE],
    });
    const sent = await chat.reply(DELIVERY_ANSWER_TEXT);
    const answerId = sent.body.answer?.id ?? '';
    const unrated = await chat.readConversation();
    await chat.act('feedback', { messageId: answerId, value: 'not_helpful' });

    const rated = await chat.readConversation();

    const feedbackOf = (body: unknown): unknown[] =>
      (body as WidgetConversationResponse).conversation?.messages.map(
        ({ feedback }) => feedback,
      ) ?? [];
    expect(feedbackOf(unrated.body)).toEqual([null, null]);
    expect(feedbackOf(rated.body)).toEqual([null, 'not_helpful']);
  });

  it('RN-17 internal notes and streaming messages never reach the visitor and agents show a first name', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const conversation = await chat.seedConversation({ status: 'waiting' });
    const agent = buildUser({ name: 'Ana Souza' });
    await chat.db.insert(users).values(agent);
    const membership = buildMembership(chat.organizationId, agent.id, 'agent');
    await chat.db.insert(memberships).values(membership);
    await chat.seedMessage(conversation.id, {
      content: 'private note about the refund',
      authorType: 'agent',
      authorMembershipId: membership.id,
      isInternalNote: true,
      createdAt: secondsAfterChatStart(1),
    });
    await chat.seedMessage(conversation.id, {
      content: 'Still typing',
      authorType: 'ai',
      status: 'streaming',
      createdAt: secondsAfterChatStart(2),
    });
    const reply = await chat.seedMessage(conversation.id, {
      content: 'Hello, how can I help?',
      authorType: 'agent',
      authorMembershipId: membership.id,
      createdAt: secondsAfterChatStart(3),
    });

    const response = await chat.readConversation();

    const body = response.body as WidgetConversationResponse;
    expect(body.conversation?.messages).toMatchObject([
      { id: reply.id, authorType: 'agent', authorName: 'Ana', canRate: false },
    ]);
    expect(response.text).not.toContain('private note');
    expect(response.text).not.toContain('Souza');
    expect(response.text).not.toContain('Still typing');
  });

  it('RF-AI-09 offers the handoff on the latest answer after two fallbacks when handoff is on', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const conversation = await chat.seedConversation();
    const at = (seconds: number, overrides: Partial<NewMessage>) =>
      chat.seedMessage(conversation.id, {
        createdAt: secondsAfterChatStart(seconds),
        ...overrides,
      });
    await at(1, {});
    const first = await at(2, { authorType: 'ai', outcome: 'no_match', content: 'Sorry' });
    await at(3, {});
    const second = await at(4, { authorType: 'ai', outcome: 'fallback', content: 'Sorry again' });

    const response = await chat.readConversation();

    const body = response.body as WidgetConversationResponse;
    const offers = body.conversation?.messages.map(({ id, offerHandoff }) => ({
      id,
      offerHandoff,
    }));
    expect(offers?.filter(({ offerHandoff }) => offerHandoff)).toEqual([
      { id: second.id, offerHandoff: true },
    ]);
    expect(offers?.find(({ id }) => id === first.id)).toEqual({
      id: first.id,
      offerHandoff: false,
    });
    await at(5, {});
    const afterNewQuestion = (await chat.readConversation()).body as WidgetConversationResponse;
    expect(afterNewQuestion.conversation?.messages.some(({ offerHandoff }) => offerHandoff)).toBe(
      false,
    );
  });

  it('RF-AI-09 never offers the handoff when it is disabled', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_OFF });
    const conversation = await chat.seedConversation();
    await chat.seedMessage(conversation.id, {
      authorType: 'ai',
      outcome: 'no_match',
      createdAt: secondsAfterChatStart(1),
    });
    await chat.seedMessage(conversation.id, {
      authorType: 'ai',
      outcome: 'fallback',
      createdAt: secondsAfterChatStart(2),
    });

    const response = await chat.readConversation();

    const body = response.body as WidgetConversationResponse;
    expect(body.conversation?.messages.some(({ offerHandoff }) => offerHandoff)).toBe(false);
  });

  it('RN-18 visitor B cannot read visitor A conversation', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const conversation = await chat.seedConversation();
    await chat.seedMessage(conversation.id, { content: 'visitor A secret question' });
    const other = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW, { locale: 'en' });

    const response = await chat.readConversationAs(other.token);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ conversation: null });
    expect(response.text).not.toContain('secret');
  });

  it('answers VISITOR_SESSION_INVALID without a valid token', async () => {
    const chat = await setupVisitorChat();

    const response = await chat.readConversationAs('vt_invalid');

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'VISITOR_SESSION_INVALID' });
  });
});

const answeredChat = async () => {
  const chat = await setupVisitorChat({
    assistant: HANDOFF_ON,
    knowledge: [DELIVERY_KNOWLEDGE],
  });
  const { body } = await chat.reply(DELIVERY_ANSWER_TEXT);
  const answerId = body.answer?.id ?? '';
  const storedFeedback = async () =>
    (await chat.db.select().from(messages).where(eq(messages.id, answerId)))[0]?.feedback;
  return { chat, answerId, storedFeedback };
};

describe('POST /api/widget/feedback', () => {
  it('RF-AI-10 feedback is saved, replaced and cleared on an AI answer', async () => {
    const { chat, answerId, storedFeedback } = await answeredChat();

    const saved = await chat.act('feedback', { messageId: answerId, value: 'helpful' });
    const savedValue = await storedFeedback();
    const replaced = await chat.act('feedback', { messageId: answerId, value: 'not_helpful' });
    const replacedValue = await storedFeedback();
    const cleared = await chat.act('feedback', { messageId: answerId, value: null });
    const clearedValue = await storedFeedback();

    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ messageId: answerId, value: 'helpful' });
    expect(savedValue).toBe('helpful');
    expect(replaced.body).toEqual({ messageId: answerId, value: 'not_helpful' });
    expect(replacedValue).toBe('not_helpful');
    expect(cleared.body).toEqual({ messageId: answerId, value: null });
    expect(clearedValue).toBeNull();
  });

  it('RF-AI-10 feedback is allowed after the conversation is closed', async () => {
    const { chat, answerId, storedFeedback } = await answeredChat();
    await chat.db
      .update(conversations)
      .set({ status: 'closed', closedAt: CHAT_NOW, closedBy: 'visitor' })
      .where(eq(conversations.organizationId, chat.organizationId));

    const response = await chat.act('feedback', { messageId: answerId, value: 'helpful' });

    expect(response.status).toBe(200);
    expect(await storedFeedback()).toBe('helpful');
  });

  it('RF-AI-10 feedback on a visitor message, a fallback or a missing message answers NOT_FOUND', async () => {
    const { chat } = await answeredChat();
    const conversation = (await chat.storedConversations())[0];
    const fallback = await chat.seedMessage(conversation?.id ?? '', {
      authorType: 'ai',
      outcome: 'fallback',
      content: 'Sorry',
    });
    const visitorMessage = (await chat.storedMessages()).find(
      (row) => row.authorType === 'visitor',
    );

    const targets = [fallback.id, visitorMessage?.id ?? '', uuidv7()];
    const responses = await Promise.all(
      targets.map((messageId) => chat.act('feedback', { messageId, value: 'helpful' })),
    );

    expect(responses.map(({ status }) => status)).toEqual([404, 404, 404]);
    expect(responses.map(({ body }) => (body as { code: string }).code)).toEqual([
      'NOT_FOUND',
      'NOT_FOUND',
      'NOT_FOUND',
    ]);
    const stored = await chat.storedMessages();
    expect(stored.every((row) => row.feedback === null)).toBe(true);
  });

  it('RN-18 visitor B cannot rate visitor A answers, even in the same organization', async () => {
    const { chat, answerId, storedFeedback } = await answeredChat();
    const other = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW, { locale: 'en' });

    const response = await chat.actAs(other.token, 'feedback', {
      messageId: answerId,
      value: 'not_helpful',
    });

    expect(response.status).toBe(404);
    expect(await storedFeedback()).toBeNull();
  });

  it('SEG-01 a visitor token of organization A cannot rate an answer of organization B', async () => {
    const { chat } = await answeredChat();
    const foreign = await answeredChat();

    const response = await chat.act('feedback', {
      messageId: foreign.answerId,
      value: 'not_helpful',
    });

    expect(response.status).toBe(404);
    expect(await foreign.storedFeedback()).toBeNull();
  });

  it('answers VALIDATION_FAILED for a bad message id or value and VISITOR_SESSION_INVALID without a token', async () => {
    const { chat, answerId } = await answeredChat();

    const badId = await chat.act('feedback', { messageId: 'not-a-uuid', value: 'helpful' });
    const badValue = await chat.act('feedback', { messageId: answerId, value: 'great' });
    const missingValue = await chat.act('feedback', { messageId: answerId });
    const anonymous = await chat.actAs('vt_invalid', 'feedback', {
      messageId: answerId,
      value: 'helpful',
    });

    expect([badId, badValue, missingValue].map(({ status }) => status)).toEqual([400, 400, 400]);
    expect(badId.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(anonymous.status).toBe(401);
  });
});

describe('visitor action rate limit', () => {
  it('SEG-16 the 21st visitor action within a minute answers RATE_LIMITED with Retry-After', async () => {
    const { chat, answerId } = await answeredChat();
    const actions = ['feedback', 'handoff', 'contact', 'close'];

    const responses = [];
    for (let index = 0; index < VISITOR_ACTION_RATE_LIMIT.limit; index += 1) {
      responses.push(
        await chat.act(actions[index % actions.length] ?? 'feedback', {
          messageId: answerId,
          value: 'helpful',
        }),
      );
    }
    const limited = await chat.act('feedback', { messageId: answerId, value: 'helpful' });

    expect(responses.some(({ status }) => status === 429)).toBe(false);
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(limited.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('SEG-16 the limit is per visitor and does not cover the conversation or message routes', async () => {
    const { chat, answerId } = await answeredChat();
    const other = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW, { locale: 'en' });
    for (let index = 0; index < VISITOR_ACTION_RATE_LIMIT.limit; index += 1) {
      await chat.act('feedback', { messageId: answerId, value: 'helpful' });
    }

    const blocked = await chat.act('feedback', { messageId: answerId, value: 'helpful' });
    const otherVisitor = await chat.actAs(other.token, 'feedback', {
      messageId: answerId,
      value: 'helpful',
    });
    const conversation = await chat.readConversation();

    expect(blocked.status).toBe(429);
    expect(otherVisitor.status).toBe(404);
    expect(conversation.status).toBe(200);
  });
});

describe('POST /api/widget/handoff', () => {
  it('RF-AI-09 handoff moves the conversation to waiting and reports agentsOnline', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const open = await chat.seedConversation();

    const response = await chat.act('handoff');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'waiting', agentsOnline: false });
    expect(await chat.storedConversations()).toMatchObject([
      { id: open.id, status: 'waiting', handoffReason: 'visitor_request', handoffAt: CHAT_NOW },
    ]);
    expect(await chat.storedMessages()).toMatchObject([
      { authorType: 'system', content: 'handoff_requested', conversationId: open.id },
    ]);
    expect(chat.events('message:new')).toMatchObject([
      { authorType: 'system', content: 'handoff_requested' },
    ]);
    expect(chat.events('conversation:status')).toEqual([{ status: 'waiting' }]);
  });

  it('RF-AI-09 accepts the two_fallbacks reason and rejects an unknown one', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation();

    const rejected = await chat.act('handoff', { reason: 'quota' });
    const accepted = await chat.act('handoff', { reason: 'two_fallbacks' });

    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(accepted.status).toBe(200);
    expect(await chat.storedConversations()).toMatchObject([
      { status: 'waiting', handoffReason: 'two_fallbacks' },
    ]);
  });

  it('RF-WID-06 agentsOnline is false with no staff socket and true with one', async () => {
    const offline = await setupVisitorChat({ assistant: HANDOFF_ON });
    await offline.seedConversation();
    const online = await setupVisitorChat({ assistant: HANDOFF_ON });
    await online.seedConversation();
    online.spy.setStaffSockets(1);

    const withoutStaff = await offline.act('handoff');
    const withStaff = await online.act('handoff', {});

    expect(withoutStaff.body).toMatchObject({ agentsOnline: false });
    expect(withStaff.body).toMatchObject({ agentsOnline: true });
  });

  it('RF-AI-09 handoff with handoff disabled answers INVALID_TRANSITION and changes nothing', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_OFF });
    await chat.seedConversation();

    const response = await chat.act('handoff');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(await chat.storedConversations()).toMatchObject([{ status: 'ai', handoffAt: null }]);
    expect(await chat.storedMessages()).toEqual([]);
    expect(chat.events('conversation:status')).toEqual([]);
  });

  it('RF-AI-09 a conversation that is not with the assistant answers INVALID_TRANSITION', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation({ status: 'waiting', handoffAt: CHAT_NOW });

    const response = await chat.act('handoff');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(await chat.storedMessages()).toEqual([]);
  });

  it('RN-16 handoff with no open conversation answers CONVERSATION_CLOSED', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation({ status: 'closed', closedAt: CHAT_NOW, closedBy: 'visitor' });

    const response = await chat.act('handoff');

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'CONVERSATION_CLOSED' });
  });

  it('CONVERSATION_CLOSED has a pt and an en message', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });

    const pt = await chat.act('handoff').set('Accept-Language', 'pt-BR');
    const en = await chat.act('handoff').set('Accept-Language', 'en-US');

    expect(pt.body).toMatchObject({ message: widgetPublicMessages.CONVERSATION_CLOSED.pt });
    expect(en.body).toMatchObject({ message: widgetPublicMessages.CONVERSATION_CLOSED.en });
  });

  it('RN-18 visitor B cannot hand off visitor A conversation', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation();
    const other = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW, { locale: 'en' });

    const response = await chat.actAs(other.token, 'handoff');

    expect(response.status).toBe(409);
    expect(await chat.storedConversations()).toMatchObject([{ status: 'ai' }]);
    expect(chat.events('conversation:status')).toEqual([]);
  });
});

describe('POST /api/widget/contact', () => {
  const CONTACT = { name: 'Maria Silva', email: 'Maria@Example.com', consent: true };

  const storedVisitor = async (chat: Awaited<ReturnType<typeof setupVisitorChat>>) => {
    const [row] = await chat.db.select().from(visitors).where(eq(visitors.id, chat.visitorId));
    return row;
  };

  const waitingChat = async (options: Parameters<typeof setupVisitorChat>[0] = {}) => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON, ...options });
    await chat.seedConversation({ status: 'waiting', handoffAt: CHAT_NOW });
    return chat;
  };

  it('RN-27 contact without consent answers CONSENT_REQUIRED and stores nothing', async () => {
    const chat = await waitingChat();

    const refused = await chat.act('contact', { ...CONTACT, consent: false });
    const missing = await chat.act('contact', { name: CONTACT.name, email: CONTACT.email });

    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(await storedVisitor(chat)).toMatchObject({ name: null, email: null, consentAt: null });
  });

  it('CONSENT_REQUIRED has a pt and an en message', async () => {
    const chat = await waitingChat();
    const body = { ...CONTACT, consent: false };

    const pt = await chat.act('contact', body).set('Accept-Language', 'pt-BR');
    const en = await chat.act('contact', body).set('Accept-Language', 'en-US');

    expect(pt.body).toMatchObject({ message: widgetPublicMessages.CONSENT_REQUIRED.pt });
    expect(en.body).toMatchObject({ message: widgetPublicMessages.CONSENT_REQUIRED.en });
  });

  it('RN-27 contact with consent saves the name, the email and the consent time', async () => {
    const chat = await waitingChat();

    const response = await chat.act('contact', CONTACT);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ saved: true });
    expect(await storedVisitor(chat)).toMatchObject({
      name: 'Maria Silva',
      email: 'maria@example.com',
      consentAt: CHAT_NOW,
    });
  });

  it('RN-27 a bad name or email answers VALIDATION_FAILED and stores nothing', async () => {
    const chat = await waitingChat();
    const longEmail = `${'a'.repeat(250)}@example.com`;

    const responses = await Promise.all([
      chat.act('contact', { ...CONTACT, email: 'not-an-email' }),
      chat.act('contact', { ...CONTACT, email: longEmail }),
      chat.act('contact', { ...CONTACT, name: '   ' }),
      chat.act('contact', { ...CONTACT, name: 'a'.repeat(81) }),
      chat.act('contact', { ...CONTACT, consent: 'yes' }),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400]);
    expect(new Set(responses.map(({ body }) => (body as { code: string }).code))).toEqual(
      new Set(['VALIDATION_FAILED']),
    );
    expect(await storedVisitor(chat)).toMatchObject({ name: null, email: null, consentAt: null });
  });

  it('RN-27 the contact needs a waiting conversation', async () => {
    const withAssistant = await setupVisitorChat({ assistant: HANDOFF_ON });
    await withAssistant.seedConversation();
    const withoutConversation = await setupVisitorChat({ assistant: HANDOFF_ON });

    const notWaiting = await withAssistant.act('contact', CONTACT);
    const none = await withoutConversation.act('contact', CONTACT);

    expect(notWaiting.status).toBe(400);
    expect(notWaiting.body).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(none.status).toBe(409);
    expect(none.body).toMatchObject({ code: 'CONVERSATION_CLOSED' });
    expect(await storedVisitor(withAssistant)).toMatchObject({ email: null, consentAt: null });
  });

  it('RN-18 visitor B leaving a contact never touches visitor A', async () => {
    const chat = await waitingChat();
    const other = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW, { locale: 'en' });

    const response = await chat.actAs(other.token, 'contact', CONTACT);

    expect(response.status).toBe(409);
    expect(await storedVisitor(chat)).toMatchObject({ name: null, email: null, consentAt: null });
  });

  it('PRIV-03 the contact details never reach the logs', async () => {
    const capture = captureLines();
    const chat = await waitingChat({
      logger: createLogger({ level: 'debug', destination: capture.destination }),
    });

    await chat.act('contact', CONTACT);
    await chat.act('contact', { ...CONTACT, email: 'broken-email@' });

    expect(capture.raw()).not.toContain('Maria');
    expect(capture.raw().toLowerCase()).not.toContain('example.com');
    expect(capture.raw()).not.toContain('broken-email');
  });
});

describe('POST /api/widget/close', () => {
  it('RF-WID-07 close ends the conversation and the next message opens a new one', async () => {
    const chat = await setupVisitorChat({
      assistant: HANDOFF_ON,
      knowledge: [DELIVERY_KNOWLEDGE],
    });
    const first = await chat.reply(DELIVERY_ANSWER_TEXT);

    const response = await chat.act('close');
    const afterClose = await chat.readConversation();
    const second = await chat.reply(DELIVERY_ANSWER_TEXT);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'closed' });
    expect(afterClose.body).toEqual({ conversation: null });
    expect(second.body.message.conversationId).not.toBe(first.body.message.conversationId);
    expect(second.body.status).toBe('ai');
    const found = await chat.storedConversations();
    expect(found.find(({ id }) => id === first.body.message.conversationId)).toMatchObject({
      status: 'closed',
      closedBy: 'visitor',
      closedAt: CHAT_NOW,
    });
    const closing = (await chat.storedMessages(first.body.message.conversationId)).at(-1);
    expect(closing).toMatchObject({ authorType: 'system', content: 'closed_by_visitor' });
    expect(chat.events('message:new')[1]).toMatchObject({
      authorType: 'system',
      content: 'closed_by_visitor',
    });
    expect(chat.events('conversation:status')).toEqual([{ status: 'closed' }]);
  });

  it('RF-WID-07 a visitor waiting for a person can close the conversation', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation({ status: 'waiting', handoffAt: CHAT_NOW });

    const response = await chat.act('close');

    expect(response.status).toBe(200);
    expect(await chat.storedConversations()).toMatchObject([
      { status: 'closed', closedBy: 'visitor' },
    ]);
  });

  it('RN-16 close with nothing open answers CONVERSATION_CLOSED', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation();

    const first = await chat.act('close');
    const second = await chat.act('close');

    expect(first.status).toBe(200);
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: 'CONVERSATION_CLOSED' });
    expect(await chat.storedMessages()).toHaveLength(1);
    expect(chat.events('conversation:status')).toEqual([{ status: 'closed' }]);
  });

  it('RN-18 visitor B cannot close visitor A conversation', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await chat.seedConversation();
    const other = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW, { locale: 'en' });

    const response = await chat.actAs(other.token, 'close');

    expect(response.status).toBe(409);
    expect(await chat.storedConversations()).toMatchObject([{ status: 'ai', closedAt: null }]);
    expect(chat.events('conversation:status')).toEqual([]);
  });
});
