import { asc, eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import {
  citations,
  conversations,
  messages,
  unansweredQuestions,
  type NewAssistantSettings,
  type NewConversation,
  type NewMessage,
  type NewOrganization,
  type NewVisitor,
} from '../../src/database/schema/index.js';
import type { Clock } from '../../src/lib/clock.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import type { LlmProvider } from '../../src/llm/types.js';
import type { WebhookEventsPort } from '../../src/modules/webhooks/index.js';
import type { SendWidgetMessageResponse } from '../../src/modules/conversations/widget-messages.model.js';
import { buildTestApp, sharedDb } from '../fixtures/app.js';
import { insertKnowledge, type KnowledgeEntry } from './assistant-knowledge.js';
import { createRealtimeSpy } from './realtime-spy.js';
import { asVisitor } from './visitor-requests.js';
import { seedVisitorSession } from './widget-public-rows.js';
import { buildConversation, buildMessage } from './widget-rows.js';

export const CHAT_NOW = new Date('2026-06-01T10:00:00.000Z');

export const secondsAfterChatStart = (seconds: number): Date =>
  new Date(CHAT_NOW.getTime() + seconds * 1000);

export const DELIVERY_ANSWER_TEXT = 'Delivery takes three business days.';

export const DELIVERY_KNOWLEDGE: KnowledgeEntry = {
  title: 'Delivery policy',
  content: DELIVERY_ANSWER_TEXT,
  sourceUrl: 'https://shop.example/delivery',
};

export interface VisitorChatOptions {
  answers?: string[];
  llm?: LlmProvider;
  assistant?: Partial<NewAssistantSettings>;
  organization?: Partial<NewOrganization>;
  visitor?: Partial<NewVisitor>;
  knowledge?: KnowledgeEntry[];
  clock?: Clock;
  logger?: Logger;
  env?: Record<string, string>;
  webhookEvents?: WebhookEventsPort;
}

export interface SendOptions {
  clientId?: string;
  pageUrl?: string;
  forwardedFor?: string;
}

export const setupVisitorChat = async (options: VisitorChatOptions = {}) => {
  const db = sharedDb();
  const clock = options.clock ?? (() => CHAT_NOW);
  const seed = await seedVisitorSession(
    db,
    CHAT_NOW,
    { locale: 'en', ...options.visitor },
    {
      ...(options.organization ? { organization: options.organization } : {}),
      ...(options.assistant ? { assistant: options.assistant } : {}),
    },
  );
  for (const entry of options.knowledge ?? []) {
    await insertKnowledge(db, seed.organizationId, entry);
  }
  const spy = createRealtimeSpy();
  const app = buildTestApp(
    {
      clock,
      ...(options.logger ? { logger: options.logger } : {}),
      ...(options.webhookEvents ? { webhookEvents: options.webhookEvents } : {}),
      realtime: spy.realtime,
      llm: options.llm ?? new FakeLlmProvider(options.answers ?? []),
    },
    options.env ?? {},
  );

  const authorized = (token: string, call: request.Test): request.Test =>
    asVisitor(call, { token, publicKey: seed.publicKey });

  const sendAs = (
    token: string,
    content: string,
    { clientId, pageUrl, forwardedFor }: SendOptions = {},
  ) => {
    const call = authorized(
      token,
      request(app)
        .post('/api/widget/messages')
        .send({ content, clientId: clientId ?? uuidv7(), ...(pageUrl ? { pageUrl } : {}) }),
    );
    return forwardedFor ? call.set('X-Forwarded-For', forwardedFor) : call;
  };

  const send = (content: string, sendOptions: SendOptions = {}) =>
    sendAs(seed.token, content, sendOptions);

  const readConversationAs = (token: string) =>
    authorized(token, request(app).get('/api/widget/conversation'));

  const actAs = (token: string, action: string, body?: object) => {
    const call = request(app).post(`/api/widget/${action}`);
    return authorized(token, body === undefined ? call : call.send(body));
  };

  const reply = async (content: string, sendOptions: SendOptions = {}) => {
    const response = await send(content, sendOptions);
    return { response, body: response.body as SendWidgetMessageResponse };
  };

  const storedMessages = (conversationId?: string) =>
    conversationId === undefined
      ? db
          .select()
          .from(messages)
          .where(eq(messages.organizationId, seed.organizationId))
          .orderBy(asc(messages.createdAt), asc(messages.id))
      : db
          .select()
          .from(messages)
          .where(eq(messages.conversationId, conversationId))
          .orderBy(asc(messages.createdAt), asc(messages.id));

  const storedConversations = () =>
    db.select().from(conversations).where(eq(conversations.organizationId, seed.organizationId));

  const storedCitations = () =>
    db.select().from(citations).where(eq(citations.organizationId, seed.organizationId));

  const storedUnanswered = () =>
    db
      .select()
      .from(unansweredQuestions)
      .where(eq(unansweredQuestions.organizationId, seed.organizationId));

  const seedConversation = async (
    overrides: Partial<NewConversation> = {},
    visitorId: string = seed.row.id,
  ) => {
    const row = buildConversation(seed.organizationId, visitorId, overrides);
    await db.insert(conversations).values(row);
    return row;
  };

  const seedMessage = async (conversationId: string, overrides: Partial<NewMessage> = {}) => {
    const row = buildMessage(seed.organizationId, conversationId, overrides);
    await db.insert(messages).values(row);
    return row;
  };

  const events = (event: string) => spy.visitorEventsOf(seed.row.id, event);

  return {
    db,
    app,
    spy,
    seed,
    visitorId: seed.row.id,
    organizationId: seed.organizationId,
    send,
    sendAs,
    readConversation: () => readConversationAs(seed.token),
    readConversationAs,
    act: (action: string, body?: object) => actAs(seed.token, action, body),
    actAs,
    reply,
    events,
    seedConversation,
    seedMessage,
    storedMessages,
    storedConversations,
    storedCitations,
    storedUnanswered,
  };
};

export const deltaText = (deltas: readonly unknown[]): string =>
  deltas.map((delta) => (delta as { text: string }).text).join('');
