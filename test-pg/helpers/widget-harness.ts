import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { afterEach, expect } from 'vitest';
import { conversations, messages, widgetSettings } from '../../src/database/schema/index.js';
import { systemClock } from '../../src/lib/clock.js';
import { createVisitorMessagingPort } from '../../src/modules/conversations/index.js';
import type {
  SendWidgetMessageResponse,
  WidgetConversationResponse,
} from '../../src/modules/conversations/widget-messages.model.js';
import { insertKnowledge, type KnowledgeEntry } from '../../test/helpers/assistant-knowledge.js';
import { webOrigin } from '../../test/helpers/build-app.js';
import { signUp } from '../../test/helpers/signup.js';
import { startSocketServerOn } from '../../test/helpers/socket-harness.js';
import { asVisitor, type VisitorCredentials } from '../../test/helpers/visitor-requests.js';
import {
  addVisitorSession,
  seedVisitorSession,
  type PublicWidgetSeed,
} from '../../test/helpers/widget-public-rows.js';
import { createPgTestDb } from './pg-test-db.js';

export const WIDGET_TIMEOUT_MS = 60_000;

const POOL_SIZE = 6;
const HANDSHAKE_LIMIT = { windowMs: 60_000, limit: 100_000 };

export const openWidget = async () => {
  const pg = await createPgTestDb();
  const db = pg.connect(POOL_SIZE);
  const port = createVisitorMessagingPort(systemClock);
  const server = await startSocketServerOn(
    db,
    systemClock,
    { visitorMessaging: port },
    {
      handleMessage: port.handleMessage,
      messageLimiter: port.messageLimiter,
      handshakeRateLimit: HANDSHAKE_LIMIT,
    },
  );
  const { app } = server;

  const seedVisitor = async (seed: PublicWidgetSeed = {}, knowledge: KnowledgeEntry[] = []) => {
    const visitor = await seedVisitorSession(
      db,
      new Date(),
      { locale: 'en' },
      { ...seed, assistant: { handoffEnabled: true, ...seed.assistant } },
    );
    for (const entry of knowledge) await insertKnowledge(db, visitor.organizationId, entry);
    return visitor;
  };

  const addVisitor = async (existing: { organizationId: string; publicKey: string }) => {
    const visitor = await addVisitorSession(db, existing.organizationId, new Date(), {
      locale: 'en',
    });
    return { ...existing, token: visitor.token, visitorId: visitor.row.id };
  };

  const registerOrganization = async () => {
    const owner = await signUp(app);
    const organizationId = owner.body.organization.id;
    const [settings] = await db
      .select()
      .from(widgetSettings)
      .where(eq(widgetSettings.organizationId, organizationId));
    if (settings === undefined) throw new Error('the organization has no widget settings');
    const visitor = await addVisitorSession(db, organizationId, new Date(), { locale: 'en' });
    return {
      organizationId,
      cookie: owner.cookie,
      publicKey: settings.publicKey,
      token: visitor.token,
      visitorId: visitor.row.id,
    };
  };

  const connected = async (visitor: VisitorCredentials) => {
    const client = server.connectVisitor({ token: visitor.token, publicKey: visitor.publicKey });
    expect(await server.settle(client)).toBe('connected');
    return client;
  };

  const sendMessage = (visitor: VisitorCredentials, content: string, clientId = uuidv7()) =>
    asVisitor(request(app).post('/api/widget/messages').send({ content, clientId }), visitor);

  const send = async (visitor: VisitorCredentials, content: string) => {
    const response = await sendMessage(visitor, content);
    expect(response.status).toBe(200);
    return response.body as SendWidgetMessageResponse;
  };

  const readConversation = (visitor: VisitorCredentials) =>
    asVisitor(request(app).get('/api/widget/conversation'), visitor);

  const openConversation = async (visitor: VisitorCredentials) =>
    (await readConversation(visitor)).body as WidgetConversationResponse;

  const act = (visitor: VisitorCredentials, action: string, body?: object) => {
    const call = request(app).post(`/api/widget/${action}`);
    return asVisitor(body === undefined ? call : call.send(body), visitor);
  };

  const rotateKey = async (organizationId: string, cookie: string) => {
    const response = await request(app)
      .post(`/api/orgs/${organizationId}/widget/rotate-key`)
      .set('Origin', webOrigin)
      .set('Cookie', cookie);
    expect(response.status).toBe(200);
    return (response.body as { publicKey: string }).publicKey;
  };

  const storedMessages = (organizationId: string) =>
    db.select().from(messages).where(eq(messages.organizationId, organizationId));

  const storedConversations = (organizationId: string) =>
    db.select().from(conversations).where(eq(conversations.organizationId, organizationId));

  const close = async () => {
    await server.close();
    await pg.close();
  };

  return {
    db,
    app,
    server,
    seedVisitor,
    addVisitor,
    registerOrganization,
    connected,
    sendMessage,
    send,
    readConversation,
    openConversation,
    act,
    rotateKey,
    storedMessages,
    storedConversations,
    close,
  };
};

export type WidgetHarness = Awaited<ReturnType<typeof openWidget>>;

export const useWidget = () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });
  return async (): Promise<WidgetHarness> => {
    const widget = await openWidget();
    closers.push(widget.close);
    return widget;
  };
};
