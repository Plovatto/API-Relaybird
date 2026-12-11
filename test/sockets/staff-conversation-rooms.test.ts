import { and, eq } from 'drizzle-orm';
import type { Socket } from 'socket.io-client';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/config/logger.js';
import { STAFF_MESSAGE_RATE_LIMIT, STAFF_SOCKET } from '../../src/config/conversations.js';
import {
  conversations,
  memberships,
  sessions,
  visitors,
  type Role,
} from '../../src/database/schema/index.js';
import type { StaffMessageInput, StaffTypingInput } from '../../src/sockets/staff-port.js';
import { sharedDb } from '../fixtures/app.js';
import { signUp } from '../helpers/auth.js';
import { addMember, addOrganization } from '../helpers/staff-members.js';
import { captureLines } from '../helpers/log-capture.js';
import {
  collect,
  dropTransport,
  emitWithAck,
  joinOrganization,
  openConversation,
  reconnectAfterDrop,
} from '../helpers/socket-harness.js';
import { startSocketServer, type SocketTestServer } from '../helpers/socket-server.js';
import { pause, waitUntil } from '../helpers/waiting.js';
import { seedVisitorSession } from '../helpers/widget-public-rows.js';
import { buildConversation, buildVisitor } from '../helpers/widget-rows.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');

let now = NOW;
let server: SocketTestServer;
const logs = captureLines();
const typingInputs: StaffTypingInput[] = [];
const messageInputs: StaffMessageInput[] = [];
const forbidden = { ok: false, code: 'FORBIDDEN' };

beforeAll(async () => {
  server = await startSocketServer(
    () => now,
    {},
    createLogger({ level: 'debug', destination: logs.destination }),
    (lookup) => async (organizationId, userId) => {
      const membership = await lookup(organizationId, userId);
      const hold = membershipHold;
      if (hold) {
        hold.reached = true;
        await hold.opened;
      }
      return membership;
    },
  );
  server.staffPort.bind({
    handleTyping: (input) => {
      typingInputs.push(input);
    },
    handleMessage: (input) => {
      messageInputs.push(input);
      return Promise.resolve({ ok: false, code: 'FORBIDDEN' });
    },
  });
});

afterAll(async () => {
  await server.close();
});

const connected = async (cookie: string, options?: { reconnection?: boolean }) => {
  const client = server.connect(cookie, options);
  expect(await server.settle(client)).toBe('connected');
  return client;
};

const joined = async (cookie: string, orgId: string, options?: { reconnection?: boolean }) => {
  const client = await connected(cookie, options);
  expect(await joinOrganization(client, orgId)).toEqual({ ok: true });
  return client;
};

const memberOf = (organizationId: string, role: Role) =>
  addMember(server.app, organizationId, role);

const seedConversation = async (organizationId: string) => {
  const visitorId = uuidv7();
  const id = uuidv7();
  await sharedDb()
    .insert(visitors)
    .values(buildVisitor(organizationId, { id: visitorId }));
  await sharedDb()
    .insert(conversations)
    .values(buildConversation(organizationId, visitorId, { id }));
  return id;
};

const removeMembership = (organizationId: string, userId: string) =>
  sharedDb()
    .delete(memberships)
    .where(and(eq(memberships.organizationId, organizationId), eq(memberships.userId, userId)));

interface MembershipHold {
  reached: boolean;
  open: () => void;
  opened: Promise<void>;
}

let membershipHold: MembershipHold | undefined;

const holdMembershipLookups = (): MembershipHold => {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const hold = { reached: false, open, opened };
  membershipHold = hold;
  return hold;
};

const releaseMembershipLookups = (hold: MembershipHold): void => {
  membershipHold = undefined;
  hold.open();
};

const delta = (conversationId: string, text = 'part') => ({
  conversationId,
  messageId: uuidv7(),
  text,
});

const sendMessage = (client: Socket, conversationId: string) =>
  emitWithAck(client, 'message:send', {
    conversationId,
    content: 'Hello',
    isInternalNote: false,
    clientId: uuidv7(),
  });

const followed = async (cookie: string, orgId: string, conversationId: string) => {
  const client = await joined(cookie, orgId);
  expect(await openConversation(client, conversationId)).toEqual({ ok: true });
  return { client, deltas: collect(client, 'message:delta') };
};

describe('conversation rooms', () => {
  it('RF-HUM-03 a joined member follows a conversation of the organization and receives its events', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const { deltas } = await followed(owner.cookie, orgId, conversationId);

    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));

    await waitUntil(() => deltas.length === 1);
  });

  it("SEG-01 conversation:open for another organization's conversation answers NOT_FOUND", async () => {
    const owner = await signUp(server.app);
    const outsider = await signUp(server.app);
    const foreignId = await seedConversation(outsider.body.organization.id);
    const client = await joined(owner.cookie, owner.body.organization.id);
    const deltas = collect(client, 'message:delta');

    const ack = await openConversation(client, foreignId);
    server.hub.publishToConversation(foreignId, 'message:delta', delta(foreignId));
    await pause(150);

    expect(ack).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(deltas).toEqual([]);
  });

  it('SEG-01 conversation:open for an unknown conversation answers NOT_FOUND', async () => {
    const owner = await signUp(server.app);
    const client = await joined(owner.cookie, owner.body.organization.id);

    expect(await openConversation(client, uuidv7())).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('SEG-01 a socket that has not joined an organization cannot open a conversation', async () => {
    const owner = await signUp(server.app);
    const conversationId = await seedConversation(owner.body.organization.id);
    const client = await connected(owner.cookie);

    expect(await openConversation(client, conversationId)).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
  });

  it('a malformed id answers VALIDATION_FAILED', async () => {
    const owner = await signUp(server.app);
    const client = await joined(owner.cookie, owner.body.organization.id);
    const invalid = { ok: false, code: 'VALIDATION_FAILED' };

    expect(await openConversation(client, 'not-a-uuid')).toEqual(invalid);
    expect(await emitWithAck(client, 'conversation:open', undefined)).toEqual(invalid);
    expect(await emitWithAck(client, 'conversation:leave', { conversationId: 7 })).toEqual(invalid);
  });

  it('conversation:leave stops the events of that conversation', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const { client, deltas } = await followed(owner.cookie, orgId, conversationId);

    const ack = await emitWithAck(client, 'conversation:leave', { conversationId });
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    await pause(150);

    expect(ack).toEqual({ ok: true });
    expect(deltas).toEqual([]);
  });

  it('SEG-16 the twenty-first conversation room answers RATE_LIMITED', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const client = await joined(owner.cookie, orgId);
    const acks: unknown[] = [];

    for (let index = 0; index <= STAFF_SOCKET.maxRoomsPerSocket; index += 1) {
      acks.push(await openConversation(client, await seedConversation(orgId)));
    }

    expect(acks.slice(0, STAFF_SOCKET.maxRoomsPerSocket)).not.toContainEqual({
      ok: false,
      code: 'RATE_LIMITED',
    });
    expect(acks[STAFF_SOCKET.maxRoomsPerSocket]).toEqual({ ok: false, code: 'RATE_LIMITED' });
  });

  it('SEG-16 other events keep the 30 per minute limit', async () => {
    const owner = await signUp(server.app);
    const client = await joined(owner.cookie, owner.body.organization.id);
    const acks: unknown[] = [];

    for (let index = 0; index < 29; index += 1) {
      acks.push(await openConversation(client, uuidv7()));
    }

    expect(acks).not.toContainEqual({ ok: false, code: 'RATE_LIMITED' });
    expect(await openConversation(client, uuidv7())).toEqual({ ok: false, code: 'RATE_LIMITED' });
  });

  it('switching organization leaves every conversation room', async () => {
    const owner = await signUp(server.app);
    const orgA = owner.body.organization.id;
    const orgB = await addOrganization(owner);
    const conversationId = await seedConversation(orgA);
    const { client, deltas } = await followed(owner.cookie, orgA, conversationId);

    await joinOrganization(client, orgB);
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    const reopened = await openConversation(client, conversationId);
    await pause(150);

    expect(deltas).toEqual([]);
    expect(reopened).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('joining the same organization again keeps the conversation rooms', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const { client, deltas } = await followed(owner.cookie, orgId, conversationId);

    await joinOrganization(client, orgId);
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));

    await waitUntil(() => deltas.length === 1);
  });

  it("RF-ORG-07 a removed member's sockets leave every conversation room at once", async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await memberOf(orgId, 'agent');
    const conversationId = await seedConversation(orgId);
    const ownerFollow = await followed(owner.cookie, orgId, conversationId);
    const agentFollow = await followed(agent.cookie, orgId, conversationId);

    server.hub.detachMember(agent.body.user.id, orgId);
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    const typed = await emitWithAck(agentFollow.client, 'conversation:open', {
      conversationId,
    });

    await waitUntil(() => ownerFollow.deltas.length === 1);
    await pause(150);
    expect(agentFollow.deltas).toEqual([]);
    expect(typed).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('organization deletion empties conversation rooms', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const { deltas } = await followed(owner.cookie, orgId, conversationId);

    server.hub.closeOrganization(orgId);
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    await pause(150);

    expect(deltas).toEqual([]);
  });

  it('SEG-04 a recovered socket loses conversation rooms of an organization it left', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await memberOf(orgId, 'agent');
    const conversationId = await seedConversation(orgId);
    const client = await joined(agent.cookie, orgId, { reconnection: true });
    await openConversation(client, conversationId);
    const deltas = collect(client, 'message:delta');
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    await waitUntil(() => deltas.length === 1);

    await removeMembership(orgId, agent.body.user.id);
    await reconnectAfterDrop(client);
    await pause(150);
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    await pause(150);

    expect(client.recovered).toBe(true);
    expect(deltas).toHaveLength(1);
  });

  it('a recovered socket of a current member keeps its conversation rooms', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const client = await joined(owner.cookie, orgId, { reconnection: true });
    await openConversation(client, conversationId);
    const deltas = collect(client, 'message:delta');
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    await waitUntil(() => deltas.length === 1);

    await reconnectAfterDrop(client);
    await pause(150);
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));

    await waitUntil(() => deltas.length === 2);
    expect(client.recovered).toBe(true);
  });
});

describe('typing and message:send limits', () => {
  it('SEG-16 typing beyond one per 2 s is dropped', async () => {
    typingInputs.length = 0;
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const { client } = await followed(owner.cookie, orgId, conversationId);

    client.emit('typing', { conversationId, isTyping: true });
    client.emit('typing', { conversationId, isTyping: false });
    client.emit('typing', { conversationId, isTyping: true });
    await waitUntil(() => typingInputs.length === 1);
    await pause(100);
    now = new Date(now.getTime() + STAFF_SOCKET.typingIntervalMs);
    client.emit('typing', { conversationId, isTyping: false });
    await waitUntil(() => typingInputs.length === 2);

    expect(typingInputs.map(({ isTyping }) => isTyping)).toEqual([true, false]);
    expect(typingInputs[0]).toMatchObject({ conversationId, member: { organizationId: orgId } });
  });

  it('typing for a conversation the socket has not opened is ignored', async () => {
    typingInputs.length = 0;
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const client = await joined(owner.cookie, orgId);

    client.emit('typing', { conversationId, isTyping: true });
    await pause(150);

    expect(typingInputs).toEqual([]);
  });

  it('SEG-16 the sixty-first message:send within a minute answers RATE_LIMITED across two sockets of one user', async () => {
    messageInputs.length = 0;
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const first = await joined(owner.cookie, orgId);
    const second = await joined(owner.cookie, orgId);
    const acks: unknown[] = [];

    for (let index = 0; index < STAFF_MESSAGE_RATE_LIMIT.limit; index += 1) {
      acks.push(await sendMessage(index % 2 === 0 ? first : second, conversationId));
    }
    const limited = await sendMessage(first, conversationId);

    expect(acks).toEqual(Array.from({ length: STAFF_MESSAGE_RATE_LIMIT.limit }, () => forbidden));
    expect(limited).toEqual({ ok: false, code: 'RATE_LIMITED' });
    expect(messageInputs).toHaveLength(STAFF_MESSAGE_RATE_LIMIT.limit);
    expect(messageInputs[0]).toMatchObject({
      member: { organizationId: orgId, userId: owner.body.user.id },
    });
  });

  it('SEG-01 message:send from a socket that has not joined answers NOT_FOUND', async () => {
    const owner = await signUp(server.app);
    const client = await connected(owner.cookie);

    expect(await sendMessage(client, uuidv7())).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('message:send with an invalid payload answers VALIDATION_FAILED', async () => {
    const owner = await signUp(server.app);
    const client = await joined(owner.cookie, owner.body.organization.id);

    expect(await emitWithAck(client, 'message:send', { content: 'x' })).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });

  it('presence:set answers NOT_FOUND until its item binds the handler', async () => {
    const owner = await signUp(server.app);
    const client = await joined(owner.cookie, owner.body.organization.id);

    expect(await emitWithAck(client, 'presence:set', { status: 'away' })).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await emitWithAck(client, 'presence:set', { status: 'busy' })).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });
});

describe('outbound staff events', () => {
  it('publishToConversation drops a payload that fails the contract and logs only the event name and issue paths', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const { deltas } = await followed(owner.cookie, orgId, conversationId);

    server.hub.publishToConversation(conversationId, 'message:delta', {
      conversationId,
      messageId: uuidv7(),
      text: 42,
      secret: 'do-not-log-this',
    });
    server.hub.publishToConversation(conversationId, 'unknown:event', {
      secret: 'do-not-log-this',
    });
    server.hub.publishToOrganization(orgId, 'presence:update', {
      membershipId: 'bad',
      status: 'online',
      secret: 'do-not-log-this',
    });
    await pause(150);

    const output = logs.raw();
    expect(deltas).toEqual([]);
    expect(output).toContain('staff event refused: invalid payload');
    expect(output).toContain('staff event refused: unknown event');
    expect(output).toContain('message:delta');
    expect(output).not.toContain('do-not-log-this');
  });

  it('publishToOrganization still passes events outside the staff conversation catalog', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const client = await joined(owner.cookie, orgId);
    const probes = collect(client, 'probe');

    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });

    await waitUntil(() => probes.length === 1);
  });

  it('RN-18 visitor sockets never receive staff conversation events', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const visitor = await seedVisitorSession(sharedDb(), new Date(), {});
    const visitorClient = server.connectVisitor({
      token: visitor.token,
      publicKey: visitor.publicKey,
    });
    expect(await server.settle(visitorClient)).toBe('connected');
    const received = ['message:delta', 'conversation:upsert', 'presence:update'].map((event) =>
      collect(visitorClient, event),
    );

    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    server.hub.publishToOrganization(orgId, 'presence:update', {
      membershipId: uuidv7(),
      status: 'online',
    });
    await pause(150);

    expect(received).toEqual([[], [], []]);
  });

  it('SEG-05 the handshake from another Origin is still refused', async () => {
    const owner = await signUp(server.app);

    const client = server.connect(owner.cookie, { origin: 'http://evil.example' });

    expect(await server.settle(client)).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('a dropped transport does not break the room bookkeeping of other sockets', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const conversationId = await seedConversation(orgId);
    const gone = await followed(owner.cookie, orgId, conversationId);
    const stays = await followed(owner.cookie, orgId, conversationId);

    await dropTransport(gone.client);
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));

    await waitUntil(() => stays.deltas.length === 1);
  });
});

describe('recovery after a revocation', () => {
  const droppedFollower = async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await memberOf(orgId, 'agent');
    const conversationId = await seedConversation(orgId);
    const client = await joined(agent.cookie, orgId, { reconnection: true });
    await openConversation(client, conversationId);
    const deltas = collect(client, 'message:delta');
    const probes = collect(client, 'probe');
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    await waitUntil(() => deltas.length === 1);
    await dropTransport(client);
    await waitUntil(() => server.hub.countOrganizationSockets(orgId) === 0, 500);
    return { orgId, agent, conversationId, client, deltas, probes };
  };

  const publishWhileDropped = (orgId: string, conversationId: string) => {
    server.hub.publishToConversation(conversationId, 'message:delta', delta(conversationId));
    server.hub.publishToOrganization(orgId, 'probe', { secret: true });
  };

  const expectNothingReplayed = async (dropped: Awaited<ReturnType<typeof droppedFollower>>) => {
    expect(await server.resume(dropped.client)).toBe('connected');
    await pause(200);
    expect(dropped.client.recovered).toBe(false);
    expect(dropped.deltas).toHaveLength(1);
    expect(dropped.probes).toEqual([]);
  };

  it('SEG-04 RF-ORG-07 a removed member replays nothing published while the transport was down', async () => {
    const dropped = await droppedFollower();
    await removeMembership(dropped.orgId, dropped.agent.body.user.id);
    server.hub.detachMember(dropped.agent.body.user.id, dropped.orgId);

    publishWhileDropped(dropped.orgId, dropped.conversationId);

    await expectNothingReplayed(dropped);
  });

  it('SEG-04 a deleted organization replays nothing published while the transport was down', async () => {
    const dropped = await droppedFollower();
    server.hub.closeOrganization(dropped.orgId);

    publishWhileDropped(dropped.orgId, dropped.conversationId);

    await expectNothingReplayed(dropped);
  });

  it('SEG-04 a revoked session replays nothing published while the transport was down', async () => {
    const dropped = await droppedFollower();
    const rows = await sharedDb()
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, dropped.agent.body.user.id));
    server.hub.disconnectSessions(rows.map(({ id }) => id));

    publishWhileDropped(dropped.orgId, dropped.conversationId);

    await expectNothingReplayed(dropped);
  });

  it('SEG-04 a member who is still valid replays what was published while the transport was down', async () => {
    const dropped = await droppedFollower();

    publishWhileDropped(dropped.orgId, dropped.conversationId);
    expect(await server.resume(dropped.client)).toBe('connected');

    await waitUntil(() => dropped.deltas.length === 2 && dropped.probes.length === 1, 400);
    expect(dropped.client.recovered).toBe(true);
  });

  it('SEG-04 RF-ORG-07 a member removed while org:join is looking the membership up does not join', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await memberOf(orgId, 'agent');
    const conversationId = await seedConversation(orgId);
    const client = await connected(agent.cookie);
    const probes = collect(client, 'probe');
    const hold = holdMembershipLookups();

    const joining = joinOrganization(client, orgId);
    await waitUntil(() => hold.reached, 500);
    await removeMembership(orgId, agent.body.user.id);
    server.hub.detachMember(agent.body.user.id, orgId);
    releaseMembershipLookups(hold);
    const ack = await joining;
    server.hub.publishToOrganization(orgId, 'probe', { secret: true });
    await pause(150);

    expect(ack).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(probes).toEqual([]);
    expect(await openConversation(client, conversationId)).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
  });

  it('SEG-04 RF-ORG-07 a member removed while a recovery revalidates keeps no room', async () => {
    const dropped = await droppedFollower();
    const hold = holdMembershipLookups();

    const resumed = server.resume(dropped.client);
    await waitUntil(() => hold.reached, 500);
    await removeMembership(dropped.orgId, dropped.agent.body.user.id);
    server.hub.detachMember(dropped.agent.body.user.id, dropped.orgId);
    releaseMembershipLookups(hold);
    await resumed;
    await pause(200);
    publishWhileDropped(dropped.orgId, dropped.conversationId);
    await pause(150);

    expect(dropped.deltas).toHaveLength(1);
    expect(dropped.probes).toEqual([]);
    expect(await openConversation(dropped.client, dropped.conversationId)).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
  });
});
