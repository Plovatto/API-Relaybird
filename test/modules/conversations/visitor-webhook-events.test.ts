import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import type { Database } from '../../../src/database/client.js';
import { createWebhookEventsPort } from '../../../src/modules/webhooks/index.js';
import { sharedDb, webOrigin } from '../../fixtures/app.js';
import { captureLines } from '../../helpers/log-capture.js';
import { CHAT_NOW, setupVisitorChat } from '../../helpers/visitor-chat.js';
import {
  deliveredEvents,
  deliveredTypes,
  subscribeToAllEvents,
} from '../../helpers/webhook-event-rows.js';

const HANDOFF_ON = { handoffEnabled: true };

describe('visitor conversation webhook events', () => {
  it('RF-HOOK-02 a new visitor conversation sends conversation.created', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await subscribeToAllEvents(chat.organizationId);

    const sent = await chat.reply('Where is my order?', { pageUrl: 'https://shop.example/orders' });

    const [created] = await deliveredEvents(chat.organizationId);
    expect(created).toMatchObject({
      type: 'conversation.created',
      organizationId: chat.organizationId,
      payload: {
        conversationId: sent.body.message.conversationId,
        visitorId: chat.visitorId,
        locale: 'en',
        pageUrl: 'https://shop.example/orders',
        createdAt: CHAT_NOW.toISOString(),
      },
    });
  });

  it('RF-HOOK-02 a visitor message sends message.created', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    await subscribeToAllEvents(chat.organizationId);

    const sent = await chat.reply('Where is my order?');

    const events = await deliveredEvents(chat.organizationId);
    expect(events.find(({ type }) => type === 'message.created')).toMatchObject({
      payload: {
        conversationId: sent.body.message.conversationId,
        messageId: sent.body.message.id,
        content: 'Where is my order?',
        createdAt: CHAT_NOW.toISOString(),
      },
    });
  });

  it('RN-17 agent replies, internal notes, AI answers and system messages never send message.created', async () => {
    const chat = await setupVisitorChat({
      assistant: HANDOFF_ON,
      answers: ['Delivery takes three business days.'],
    });
    await subscribeToAllEvents(chat.organizationId);

    await chat.reply('Where is my order?');
    await chat.act('handoff', { reason: 'visitor_request' });
    const conversation = (await chat.storedConversations())[0];
    await chat.seedMessage(conversation?.id ?? '', {
      authorType: 'agent',
      content: 'Staff reply',
    });
    await chat.seedMessage(conversation?.id ?? '', {
      authorType: 'agent',
      content: 'Staff only note',
      isInternalNote: true,
    });

    const stored = await chat.storedMessages(conversation?.id);
    const messageEvents = (await deliveredEvents(chat.organizationId)).filter(
      ({ type }) => type === 'message.created',
    );
    expect(stored.map(({ authorType }) => authorType)).toEqual(
      expect.arrayContaining(['visitor', 'ai', 'system', 'agent']),
    );
    expect(messageEvents).toHaveLength(1);
    expect(messageEvents[0]?.payload).toMatchObject({ content: 'Where is my order?' });
  });

  it('RF-HOOK-02 a handoff sends conversation.handoff_requested with the reason and inbox url', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const conversation = await chat.seedConversation({
      status: 'ai',
      pageUrl: 'https://shop.example/help',
    });
    await subscribeToAllEvents(chat.organizationId);

    const response = await chat.act('handoff', { reason: 'visitor_request' });

    expect(response.status).toBe(200);
    expect(await deliveredEvents(chat.organizationId)).toMatchObject([
      {
        type: 'conversation.handoff_requested',
        payload: {
          conversationId: conversation.id,
          reason: 'visitor_request',
          locale: 'en',
          pageUrl: 'https://shop.example/help',
          handoffAt: CHAT_NOW.toISOString(),
          inboxUrl: `${webOrigin}/en/app/inbox?c=${conversation.id}`,
        },
      },
    ]);
  });

  it('a contact sends contact.captured with name, email and consent time', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const conversation = await chat.seedConversation({
      status: 'waiting',
      handoffReason: 'visitor_request',
      handoffAt: CHAT_NOW,
    });
    await subscribeToAllEvents(chat.organizationId);

    const response = await chat.act('contact', {
      name: 'Ana Souza',
      email: 'ana@example.com',
      consent: true,
    });

    expect(response.status).toBe(200);
    expect(await deliveredEvents(chat.organizationId)).toMatchObject([
      {
        type: 'contact.captured',
        payload: {
          conversationId: conversation.id,
          visitorId: chat.visitorId,
          name: 'Ana Souza',
          email: 'ana@example.com',
          consentAt: CHAT_NOW.toISOString(),
        },
      },
    ]);
  });

  it('a visitor close sends conversation.closed with closedBy visitor', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const conversation = await chat.seedConversation({ status: 'ai' });
    await subscribeToAllEvents(chat.organizationId);

    await chat.act('close');

    expect(await deliveredEvents(chat.organizationId)).toMatchObject([
      {
        type: 'conversation.closed',
        payload: {
          conversationId: conversation.id,
          closedBy: 'visitor',
          closedAt: CHAT_NOW.toISOString(),
        },
      },
    ]);
  });

  it('RN-01 events carry only the emitting organization ids', async () => {
    const chat = await setupVisitorChat({ assistant: HANDOFF_ON });
    const other = await setupVisitorChat({ assistant: HANDOFF_ON });
    await subscribeToAllEvents(chat.organizationId);
    await subscribeToAllEvents(other.organizationId);

    const sent = await chat.reply('Where is my order?');

    expect(await deliveredTypes(other.organizationId)).toEqual([]);
    const events = await deliveredEvents(chat.organizationId);
    expect(events.length).toBeGreaterThan(0);
    for (const { organizationId, payload } of events) {
      expect(organizationId).toBe(chat.organizationId);
      expect(JSON.stringify(payload)).not.toContain(other.visitorId);
      expect(JSON.stringify(payload)).toContain(sent.body.message.conversationId);
    }
  });

  it('a failing webhook emit never fails the visitor message', async () => {
    const logs = captureLines();
    const brokenDb = new Proxy(sharedDb(), {
      get: (target, property, receiver): unknown =>
        property === 'select'
          ? () => {
              throw new Error('database unavailable');
            }
          : Reflect.get(target, property, receiver),
    }) as Database;
    const chat = await setupVisitorChat({
      assistant: HANDOFF_ON,
      webhookEvents: createWebhookEventsPort({
        db: brokenDb,
        clock: () => CHAT_NOW,
        logger: createLogger({ level: 'info', destination: logs.destination }),
      }),
    });
    await subscribeToAllEvents(chat.organizationId);

    const sent = await chat.reply('Where is my order?');

    expect(sent.response.status).toBe(200);
    expect(logs.raw()).toContain('webhook event emission failed');
    expect(await deliveredTypes(chat.organizationId)).toEqual([]);
  });
});
