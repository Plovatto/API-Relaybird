import { describe, expect, it } from 'vitest';
import { memberships, users, type NewMessage } from '../../../src/database/schema/index.js';
import type { WidgetConversationResponse } from '../../../src/modules/conversations/widget-messages.model.js';
import { buildMembership, buildUser } from '../../helpers/identity-rows.js';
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
      chat.seedMessage(conversation.id, { createdAt: secondsAfterChatStart(seconds), ...overrides });
    await at(1, {});
    const first = await at(2, { authorType: 'ai', outcome: 'no_match', content: 'Sorry' });
    await at(3, {});
    const second = await at(4, { authorType: 'ai', outcome: 'fallback', content: 'Sorry again' });

    const response = await chat.readConversation();

    const body = response.body as WidgetConversationResponse;
    const offers = body.conversation?.messages.map(({ id, offerHandoff }) => ({ id, offerHandoff }));
    expect(offers?.filter(({ offerHandoff }) => offerHandoff)).toEqual([
      { id: second.id, offerHandoff: true },
    ]);
    expect(offers?.find(({ id }) => id === first.id)).toEqual({ id: first.id, offerHandoff: false });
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
