import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { Socket } from 'socket.io-client';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VISITOR_LIMITS, VISITOR_SOCKET } from '../../src/config/widget.js';
import { organizations, visitors, widgetSettings } from '../../src/database/schema/index.js';
import { generateVisitorToken } from '../../src/lib/tokens.js';
import { createVisitorResolver } from '../../src/modules/widget/index.js';
import { DOCUMENT_STATUS_EVENT } from '../../src/sockets/contracts.js';
import {
  rejectVisitorMessage,
  type VisitorMessageHandler,
  type VisitorMessageInput,
  type VisitorTypingInput,
} from '../../src/sockets/index.js';
import {
  VISITOR_EVENTS,
  type VisitorMessage,
  type VisitorMessageSendAck,
} from '../../src/sockets/visitor-contracts.js';
import { sharedDb, webOrigin } from '../fixtures/app.js';
import { signUp, TEST_PASSWORD } from '../helpers/auth.js';
import { only } from '../helpers/rows.js';
import { collect, dropTransport, emitWithAck } from '../helpers/socket-harness.js';
import { startSocketServer, type SocketTestServer } from '../helpers/socket-server.js';
import { pause, waitUntil } from '../helpers/waiting.js';
import {
  addVisitorSession,
  buildPublicKey,
  seedVisitorSession,
} from '../helpers/widget-public-rows.js';

let now = new Date();
let server: SocketTestServer;
let messageHandler: VisitorMessageHandler = rejectVisitorMessage;
const typingInputs: VisitorTypingInput[] = [];
let handshakeGate: { waiting: number; promise: Promise<void> } | undefined;

beforeAll(async () => {
  const resolveVisitor = createVisitorResolver(sharedDb());
  server = await startSocketServer(() => now, {
    handshakeRateLimit: { windowMs: 60_000, limit: 100_000 },
    resolveVisitor: async (input) => {
      const visitor = await resolveVisitor(input);
      if (handshakeGate) {
        handshakeGate.waiting += 1;
        await handshakeGate.promise;
      }
      return visitor;
    },
    handleMessage: (input) => messageHandler(input),
    handleTyping: (input) => {
      typingInputs.push(input);
    },
  });
});

afterAll(async () => {
  await server.close();
});

const seedVisitor = (
  overrides: Parameters<typeof seedVisitorSession>[2] = {},
  seed: Parameters<typeof seedVisitorSession>[3] = {},
) => seedVisitorSession(sharedDb(), new Date(), overrides, seed);

const credentials = ({ token, publicKey }: { token: string; publicKey: string }) => ({
  token,
  publicKey,
});

const connected = async (
  auth: Record<string, unknown>,
  options?: { reconnection?: boolean; origin?: string | null },
) => {
  const client = server.connectVisitor(auth, options);
  expect(await server.settle(client)).toBe('connected');
  return client;
};

const messageBody = (overrides: Partial<VisitorMessage> = {}): VisitorMessage => ({
  id: uuidv7(),
  conversationId: uuidv7(),
  authorType: 'agent',
  authorName: 'Ana',
  content: 'Hello',
  status: 'final',
  citations: [],
  offerHandoff: false,
  canRate: false,
  feedback: null,
  createdAt: new Date().toISOString(),
  ...overrides,
});

const typingEvent = { isTyping: true, by: 'ai' };

const missedEvent = { isTyping: false, by: 'ai' };

const rateLimited = { ok: false, code: 'RATE_LIMITED', retryAfterSeconds: 60 };

const holdHandshakes = () => {
  let open: () => void = () => undefined;
  const gate = {
    waiting: 0,
    promise: new Promise<void>((resolve) => {
      open = resolve;
    }),
  };
  handshakeGate = gate;
  return {
    gate,
    release: () => {
      handshakeGate = undefined;
      open();
    },
  };
};

const connectedOnceFree = async (auth: Record<string, unknown>) => {
  let outcome = 'RATE_LIMITED';
  for (let attempt = 0; attempt < 20 && outcome !== 'connected'; attempt += 1) {
    await pause(25);
    outcome = await server.settle(server.connectVisitor(auth));
  }
  expect(outcome).toBe('connected');
};

const droppedAfterEvent = async (visitor: Awaited<ReturnType<typeof seedVisitor>>) => {
  const client = await connected(credentials(visitor));
  const received = collect(client, VISITOR_EVENTS.typing);
  server.hub.publishToVisitor(visitor.row.id, VISITOR_EVENTS.typing, typingEvent);
  await waitUntil(() => received.length === 1);
  await dropTransport(client);
  server.hub.publishToVisitor(visitor.row.id, VISITOR_EVENTS.typing, missedEvent);
  return { client, received };
};

const expectNotRecovered = async (client: Socket, received: unknown[]) => {
  await pause(100);
  expect(client.connected).toBe(false);
  expect(client.recovered).toBe(false);
  expect(received).toEqual([typingEvent]);
};

describe('/visitor handshake', () => {
  it('SEG-05 a handshake from another Origin or without one is refused', async () => {
    const visitor = await seedVisitor();

    const foreign = server.connectVisitor(credentials(visitor), { origin: 'http://evil.example' });
    const missing = server.connectVisitor(credentials(visitor), { origin: null });

    expect(await server.settle(foreign)).toBe('ORIGIN_NOT_ALLOWED');
    expect(await server.settle(missing)).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('SEG-05 the Origin is checked before the token', async () => {
    const client = server.connectVisitor({ token: 'garbage' }, { origin: 'http://evil.example' });

    expect(await server.settle(client)).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('RN-18 a handshake without a valid token is refused with VISITOR_SESSION_INVALID', async () => {
    const visitor = await seedVisitor();
    const attempts: (Record<string, unknown> | undefined)[] = [
      undefined,
      {},
      { publicKey: visitor.publicKey },
      { token: 42, publicKey: visitor.publicKey },
      { token: 'vt_short', publicKey: visitor.publicKey },
      { token: generateVisitorToken(), publicKey: visitor.publicKey },
      { token: visitor.token.slice(3), publicKey: visitor.publicKey },
    ];

    for (const auth of attempts) {
      expect(await server.settle(server.connectVisitor(auth))).toBe('VISITOR_SESSION_INVALID');
    }
  });

  it('RN-18 an expired token is refused', async () => {
    const visitor = await seedVisitor({ expiresAt: new Date(now.getTime() - 1000) });

    expect(await server.settle(server.connectVisitor(credentials(visitor)))).toBe(
      'VISITOR_SESSION_INVALID',
    );
  });

  it('RN-19 a handshake with a rotated, foreign or missing key is refused with WIDGET_DISABLED', async () => {
    const visitor = await seedVisitor();
    const foreign = await seedVisitor();
    await sharedDb()
      .update(widgetSettings)
      .set({ publicKey: buildPublicKey() })
      .where(eq(widgetSettings.organizationId, visitor.organizationId));
    const fresh = await seedVisitor();

    expect(await server.settle(server.connectVisitor(credentials(visitor)))).toBe(
      'WIDGET_DISABLED',
    );
    expect(
      await server.settle(
        server.connectVisitor({ token: fresh.token, publicKey: foreign.publicKey }),
      ),
    ).toBe('WIDGET_DISABLED');
    expect(await server.settle(server.connectVisitor({ token: fresh.token }))).toBe(
      'WIDGET_DISABLED',
    );
  });

  it('SEG-04 a visitor token never opens the /staff namespace', async () => {
    const visitor = await seedVisitor();

    const client = server.connect(`rb_session=${visitor.token}`);

    expect(await server.settle(client)).toBe('UNAUTHENTICATED');
  });

  it('SEG-16 a fourth connection of the same visitor is refused and a closed one frees its slot', async () => {
    const visitor = await seedVisitor();
    const other = await seedVisitor();
    const first = await connected(credentials(visitor));
    await connected(credentials(visitor));
    await connected(credentials(visitor));

    expect(await server.settle(server.connectVisitor(credentials(visitor)))).toBe('RATE_LIMITED');
    await connected(credentials(other));

    first.close();
    await connectedOnceFree(credentials(visitor));
  });

  it('SEG-16 a handshake abandoned while it was checked does not keep a connection slot', async () => {
    const visitor = await seedVisitor();
    const { gate, release } = holdHandshakes();

    try {
      const abandoned = Array.from({ length: 3 }, () =>
        server.connectVisitor(credentials(visitor)),
      );
      await waitUntil(() => gate.waiting === 3);
      for (const client of abandoned) client.close();
      await pause(100);
    } finally {
      release();
    }
    await pause(100);

    for (let index = 0; index < 3; index += 1) await connected(credentials(visitor));
  });

  it('RF-WID-12 stores the page origin only when it matches the allowed domains', async () => {
    const allowed = await seedVisitor({}, { widget: { allowedDomains: ['shop.example'] } });
    const refused = await seedVisitor({}, { widget: { allowedDomains: ['shop.example'] } });

    await connected({ ...credentials(allowed), pageOrigin: 'https://shop.example' });
    await connected({ ...credentials(refused), pageOrigin: 'https://evil.example' });

    const stored = async (id: string) =>
      only(await sharedDb().select().from(visitors).where(eq(visitors.id, id))).lastOrigin;
    expect(await stored(allowed.row.id)).toBe('https://shop.example');
    expect(await stored(refused.row.id)).toBeNull();
  });
});

describe('/visitor rooms', () => {
  it('RN-18 an event published to visitor A never reaches visitor B', async () => {
    const visitorA = await seedVisitor();
    const visitorB = await seedVisitor();
    const firstA = await connected(credentials(visitorA));
    const secondA = await connected(credentials(visitorA));
    const clientB = await connected(credentials(visitorB));
    const receivedFirst = collect(firstA, 'typing');
    const receivedSecond = collect(secondA, 'typing');
    const receivedB = collect(clientB, 'typing');

    server.hub.publishToVisitor(visitorA.row.id, 'typing', typingEvent);

    await waitUntil(() => receivedFirst.length === 1 && receivedSecond.length === 1);
    await pause(100);
    expect(receivedFirst).toEqual([typingEvent]);
    expect(receivedB).toEqual([]);
  });

  it('RN-18 visitor sockets never receive staff events of their organization', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));
    const statuses = collect(client, DOCUMENT_STATUS_EVENT);
    const probes = collect(client, 'probe');

    server.hub.publishToOrganization(visitor.organizationId, DOCUMENT_STATUS_EVENT, {
      documentId: uuidv7(),
      status: 'ready',
      progress: 100,
      errorCode: null,
    });
    server.hub.publishToOrganization(visitor.organizationId, 'probe', { secret: true });
    client.emit('org:join', { orgId: visitor.organizationId });
    await pause(150);

    expect(statuses).toEqual([]);
    expect(probes).toEqual([]);
    expect(server.hub.countOrganizationSockets(visitor.organizationId)).toBe(0);
  });

  it('RN-17 an event whose payload carries unexpected fields is not delivered', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));
    const received = collect(client, VISITOR_EVENTS.messageNew);
    const valid = messageBody();

    server.hub.publishToVisitor(visitor.row.id, VISITOR_EVENTS.messageNew, {
      ...messageBody(),
      isInternalNote: true,
    });
    server.hub.publishToVisitor(
      visitor.row.id,
      VISITOR_EVENTS.messageNew,
      messageBody({ authorName: 'Ana Souza' }),
    );
    server.hub.publishToVisitor(visitor.row.id, 'unknown:event', { n: 1 });
    server.hub.publishToVisitor(visitor.row.id, VISITOR_EVENTS.messageSend, { n: 1 });
    server.hub.publishToVisitor(visitor.row.id, VISITOR_EVENTS.messageNew, valid);

    await waitUntil(() => received.length === 1);
    await pause(100);
    expect(received).toEqual([valid]);
  });
});

describe('/visitor disconnections', () => {
  it('RF-WID-09 rotating the key disconnects the organization visitors only', async () => {
    const owner = await signUp(server.app);
    const organizationId = owner.body.organization.id;
    const settings = only(
      await sharedDb()
        .select()
        .from(widgetSettings)
        .where(eq(widgetSettings.organizationId, organizationId)),
    );
    const visitor = await addVisitorSession(sharedDb(), organizationId, new Date());
    const bystander = await seedVisitor();
    const client = await connected({ token: visitor.token, publicKey: settings.publicKey });
    const other = await connected(credentials(bystander));

    const response = await request(server.app)
      .post(`/api/orgs/${organizationId}/widget/rotate-key`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie);

    expect(response.status).toBe(200);
    await waitUntil(() => !client.connected);
    await pause(100);
    expect(other.connected).toBe(true);
    expect(
      await server.settle(
        server.connectVisitor({ token: visitor.token, publicKey: settings.publicKey }),
      ),
    ).toBe('WIDGET_DISABLED');
  });

  it('RF-WID-09 a handshake that passed the key check before a rotation is dropped once it connects', async () => {
    const visitor = await seedVisitor();
    const { gate, release } = holdHandshakes();
    const client = server.connectVisitor(credentials(visitor));
    const received = collect(client, VISITOR_EVENTS.typing);

    try {
      await waitUntil(() => gate.waiting === 1);
      server.hub.disconnectVisitors(visitor.organizationId);
    } finally {
      release();
    }
    await pause(150);
    server.hub.publishToVisitor(visitor.row.id, VISITOR_EVENTS.typing, typingEvent);
    await pause(100);

    expect(client.connected).toBe(false);
    expect(received).toEqual([]);
    const later = await connected(credentials(visitor));
    await pause(100);
    expect(later.connected).toBe(true);
  });

  it('RF-ORG-10 organization deletion disconnects its visitors', async () => {
    const owner = await signUp(server.app);
    const { id, name } = owner.body.organization;
    const settings = only(
      await sharedDb().select().from(widgetSettings).where(eq(widgetSettings.organizationId, id)),
    );
    const visitor = await addVisitorSession(sharedDb(), id, new Date());
    const bystander = await seedVisitor();
    const client = await connected({ token: visitor.token, publicKey: settings.publicKey });
    const other = await connected(credentials(bystander));

    const response = await request(server.app)
      .delete(`/api/orgs/${id}`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .send({ name, password: TEST_PASSWORD });

    expect(response.status).toBe(204);
    await waitUntil(() => !client.connected);
    await pause(100);
    expect(other.connected).toBe(true);
    expect(
      await server.settle(
        server.connectVisitor({ token: visitor.token, publicKey: settings.publicKey }),
      ),
    ).toBe('WIDGET_DISABLED');
  });

  it('SEG-04 a recovered connection keeps its room and receives the missed events', async () => {
    const visitor = await seedVisitor();
    const { client, received } = await droppedAfterEvent(visitor);

    expect(await server.resume(client)).toBe('connected');

    await waitUntil(() => received.length === 2);
    expect(client.recovered).toBe(true);
    expect(received).toEqual([typingEvent, missedEvent]);
  });

  it('RN-19 a key rotated while the socket was down refuses the recovery with WIDGET_DISABLED', async () => {
    const visitor = await seedVisitor();
    const { client, received } = await droppedAfterEvent(visitor);
    await sharedDb()
      .update(widgetSettings)
      .set({ publicKey: buildPublicKey() })
      .where(eq(widgetSettings.organizationId, visitor.organizationId));

    expect(await server.resume(client)).toBe('WIDGET_DISABLED');

    await expectNotRecovered(client, received);
  });

  it('RF-ORG-10 an organization deleted while the socket was down refuses the recovery', async () => {
    const visitor = await seedVisitor();
    const { client, received } = await droppedAfterEvent(visitor);
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: new Date() })
      .where(eq(organizations.id, visitor.organizationId));

    expect(await server.resume(client)).toBe('WIDGET_DISABLED');

    await expectNotRecovered(client, received);
  });

  it('RN-18 a token expired while the socket was down refuses the recovery with VISITOR_SESSION_INVALID', async () => {
    const visitor = await seedVisitor();
    const { client, received } = await droppedAfterEvent(visitor);
    await sharedDb()
      .update(visitors)
      .set({ expiresAt: new Date(now.getTime() - 1000) })
      .where(eq(visitors.id, visitor.row.id));

    expect(await server.resume(client)).toBe('VISITOR_SESSION_INVALID');

    await expectNotRecovered(client, received);
  });

  it('SEG-16 a recovery counts against the 3 connections per visitor', async () => {
    const visitor = await seedVisitor();
    const { client, received } = await droppedAfterEvent(visitor);
    await connected(credentials(visitor));
    await connected(credentials(visitor));
    await connectedOnceFree(credentials(visitor));

    expect(await server.resume(client)).toBe('RATE_LIMITED');

    await expectNotRecovered(client, received);
  });

  it('SEG-16 a packet above the size limit closes the socket', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));

    client.emit(VISITOR_EVENTS.messageSend, { content: 'x'.repeat(200_000), clientId: 'big' });

    await waitUntil(() => !client.connected);
  });
});

describe('RF-WID-06 organization socket count', () => {
  it('counts the staff sockets in the organization room and ignores visitors', async () => {
    const owner = await signUp(server.app);
    const organizationId = owner.body.organization.id;
    const visitor = await addVisitorSession(sharedDb(), organizationId, new Date());
    const settings = only(
      await sharedDb()
        .select()
        .from(widgetSettings)
        .where(eq(widgetSettings.organizationId, organizationId)),
    );
    await connected({ token: visitor.token, publicKey: settings.publicKey });
    expect(server.hub.countOrganizationSockets(organizationId)).toBe(0);

    const staff = server.connect(owner.cookie);
    expect(await server.settle(staff)).toBe('connected');
    await emitWithAck(staff, 'org:join', { orgId: organizationId });

    expect(server.hub.countOrganizationSockets(organizationId)).toBe(1);
  });
});

describe('message:send', () => {
  const send = (client: Socket, payload: unknown) =>
    emitWithAck(client, VISITOR_EVENTS.messageSend, payload);

  const validPayload = (overrides: Record<string, unknown> = {}) => ({
    content: 'How long is delivery?',
    clientId: uuidv7(),
    ...overrides,
  });

  it('RF-WID-05 acks NOT_FOUND with the default handler', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));

    expect(await send(client, validPayload())).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('RN-26 an invalid payload answers VALIDATION_FAILED without reaching the handler', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));
    const reached: unknown[] = [];
    messageHandler = (input) => {
      reached.push(input);
      return rejectVisitorMessage(input);
    };
    const invalid: unknown[] = [
      undefined,
      'text',
      validPayload({ content: '   ' }),
      validPayload({ content: 'x'.repeat(VISITOR_LIMITS.messageMaxLength + 1) }),
      validPayload({ clientId: '' }),
      validPayload({ pageUrl: 'javascript:alert(1)' }),
      { content: 'No client id' },
    ];

    try {
      for (const payload of invalid) {
        expect(await send(client, payload)).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
      }
    } finally {
      messageHandler = rejectVisitorMessage;
    }
    expect(reached).toEqual([]);
  });

  it('RF-WID-05 hands the trimmed message and the authenticated visitor to the handler and returns its ack', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));
    const calls: VisitorMessageInput[] = [];
    const stored = messageBody({ authorType: 'visitor', authorName: null, content: 'Hi' });
    messageHandler = (input) => {
      calls.push(input);
      return Promise.resolve({ ok: true, message: stored });
    };

    try {
      const ack = await send(client, {
        content: '  Hi  ',
        clientId: 'c-1',
        pageUrl: 'https://shop.example/cart',
        visitorId: 'forged',
      });

      expect(ack).toEqual({ ok: true, message: stored });
    } finally {
      messageHandler = rejectVisitorMessage;
    }
    expect(calls).toMatchObject([
      {
        address: expect.stringContaining('127.0.0.1') as unknown,
        visitor: {
          visitorId: visitor.row.id,
          organizationId: visitor.organizationId,
          locale: 'pt',
        },
        message: { content: 'Hi', clientId: 'c-1', pageUrl: 'https://shop.example/cart' },
      },
    ]);
  });

  it('a failing handler or an ack that leaks fields answers INTERNAL_ERROR', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));

    try {
      messageHandler = () => Promise.reject(new Error('boom'));
      expect(await send(client, validPayload())).toEqual({ ok: false, code: 'INTERNAL_ERROR' });
      messageHandler = () =>
        Promise.resolve({
          ok: true,
          message: { ...messageBody(), isInternalNote: true },
        } as unknown as VisitorMessageSendAck);
      expect(await send(client, validPayload())).toEqual({ ok: false, code: 'INTERNAL_ERROR' });
    } finally {
      messageHandler = rejectVisitorMessage;
    }
  });

  it('SEG-11 more than 10 messages per minute per visitor answer RATE_LIMITED across its sockets and reconnections', async () => {
    const visitor = await seedVisitor();
    const first = await connected(credentials(visitor));
    const second = await connected(credentials(visitor));
    const acks: unknown[] = [];

    for (let index = 0; index < 6; index += 1) acks.push(await send(first, validPayload()));
    for (let index = 0; index < 4; index += 1) acks.push(await send(second, validPayload()));
    first.close();
    const reconnected = await connected(credentials(visitor));

    expect(acks).not.toContainEqual(rateLimited);
    expect(await send(reconnected, validPayload())).toEqual(rateLimited);
    expect(await send(second, validPayload())).toEqual(rateLimited);
  });

  it('SEG-16 invalid messages count against the limit too', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));

    for (let index = 0; index < 10; index += 1) await send(client, { content: '' });

    expect(await send(client, validPayload())).toEqual(rateLimited);
  });
});

describe('unknown events', () => {
  it('SEG-16 more than 30 unknown events per minute close the socket', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));
    const probe = { orgId: visitor.organizationId };

    for (let index = 0; index < 30; index += 1) client.emit('org:join', probe);
    await pause(150);
    expect(client.connected).toBe(true);
    client.emit('org:join', probe);

    await waitUntil(() => !client.connected);
  });
});

describe('/visitor handshake rate limit', () => {
  it('SEG-16 handshakes above the limit per IP answer RATE_LIMITED before the token lookup', async () => {
    let clock = new Date();
    const lookups: unknown[] = [];
    const resolveVisitor = createVisitorResolver(sharedDb());
    const limited = await startSocketServer(() => clock, {
      handshakeRateLimit: { windowMs: 60_000, limit: 2 },
      resolveVisitor: (input) => {
        lookups.push(input);
        return resolveVisitor(input);
      },
    });
    const visitor = await seedVisitor();
    const attempt = () => limited.settle(limited.connectVisitor(credentials(visitor)));

    try {
      expect([await attempt(), await attempt(), await attempt()]).toEqual([
        'connected',
        'connected',
        'RATE_LIMITED',
      ]);
      expect(lookups).toHaveLength(2);
      clock = new Date(clock.getTime() + 60_000);
      expect(await attempt()).toBe('connected');
    } finally {
      await limited.close();
    }
    expect(VISITOR_SOCKET.handshakeRateLimit).toEqual({ windowMs: 60_000, limit: 30 });
  });
});

describe('typing', () => {
  it('SEG-16 typing is limited to one per 2 seconds and extra events are dropped', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));
    const original = now;
    const seen = () => typingInputs.filter((input) => input.visitor.visitorId === visitor.row.id);

    try {
      client.emit(VISITOR_EVENTS.typing, { isTyping: true });
      client.emit(VISITOR_EVENTS.typing, { isTyping: false });
      client.emit(VISITOR_EVENTS.typing, { isTyping: true });
      await waitUntil(() => seen().length === 1);
      await pause(150);
      expect(seen().map((input) => input.isTyping)).toEqual([true]);

      now = new Date(original.getTime() + 2000);
      client.emit(VISITOR_EVENTS.typing, { isTyping: false });
      await waitUntil(() => seen().length === 2);
      expect(seen().map((input) => input.isTyping)).toEqual([true, false]);
    } finally {
      now = original;
    }
  });

  it('an invalid typing payload is ignored', async () => {
    const visitor = await seedVisitor();
    const client = await connected(credentials(visitor));

    client.emit(VISITOR_EVENTS.typing, { isTyping: 'yes' });
    await pause(150);

    expect(typingInputs.filter((input) => input.visitor.visitorId === visitor.row.id)).toEqual([]);
  });
});
