import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { Socket } from 'socket.io-client';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STAFF_MESSAGE_RATE_LIMIT } from '../../src/config/conversations.js';
import {
  conversations,
  memberships,
  messages,
  visitors,
  type NewConversation,
} from '../../src/database/schema/index.js';
import { sharedDb, webOrigin } from '../fixtures/app.js';
import { signUp } from '../helpers/auth.js';
import {
  collect,
  emitWithAck,
  joinOrganization,
  openConversation,
} from '../helpers/socket-harness.js';
import { startSocketServer, type SocketTestServer } from '../helpers/socket-server.js';
import { only } from '../helpers/rows.js';
import { pause, waitUntil } from '../helpers/waiting.js';
import { buildConversation, buildVisitor } from '../helpers/widget-rows.js';

let server: SocketTestServer;

beforeAll(async () => {
  server = await startSocketServer();
});

afterAll(async () => {
  await server.close();
});

const membershipIdOf = async (userId: string): Promise<string> =>
  only(await sharedDb().select().from(memberships).where(eq(memberships.userId, userId))).id;

const seedConversation = async (
  organizationId: string,
  overrides: Partial<NewConversation> = {},
) => {
  const visitor = buildVisitor(organizationId);
  await sharedDb().insert(visitors).values(visitor);
  const row = buildConversation(organizationId, visitor.id, overrides);
  await sharedDb().insert(conversations).values(row);
  return row.id;
};

const setup = async () => {
  const owner = await signUp(server.app);
  const organizationId = owner.body.organization.id;
  const membershipId = await membershipIdOf(owner.body.user.id);
  const client = server.connect(owner.cookie);
  expect(await server.settle(client)).toBe('connected');
  expect(await joinOrganization(client, organizationId)).toEqual({ ok: true });
  return { owner, organizationId, membershipId, client };
};

const send = (client: Socket, conversationId: string, overrides: Record<string, unknown> = {}) =>
  emitWithAck(client, 'message:send', {
    conversationId,
    content: 'Hello',
    isInternalNote: false,
    clientId: uuidv7(),
    ...overrides,
  });

const assigned = (membershipId: string): Partial<NewConversation> => ({
  status: 'assigned',
  assignedTo: membershipId,
  assignedAt: new Date(),
});

describe('message:send', () => {
  it('RF-HUM-03 a reply over the socket is acknowledged with the stored message and reaches the conversation room', async () => {
    const { organizationId, membershipId, client } = await setup();
    const id = await seedConversation(organizationId, assigned(membershipId));
    expect(await openConversation(client, id)).toEqual({ ok: true });
    const received = collect(client, 'message:new');

    const ack = await send(client, id, { content: 'On it' });

    expect(ack).toMatchObject({
      ok: true,
      message: { conversationId: id, authorType: 'agent', content: 'On it', isInternalNote: false },
    });
    await waitUntil(() => received.length === 1);
  });

  it('RN-26 an agent message over 4,000 characters answers VALIDATION_FAILED', async () => {
    const { organizationId, membershipId, client } = await setup();
    const id = await seedConversation(organizationId, assigned(membershipId));

    expect(await send(client, id, { content: 'a'.repeat(4001) })).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
    expect(await send(client, id, { content: '   ' })).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });

  it('whitespace-only content answers VALIDATION_FAILED for replies and notes', async () => {
    const { organizationId, membershipId, client } = await setup();
    const id = await seedConversation(organizationId, assigned(membershipId));
    const invalid = { ok: false, code: 'VALIDATION_FAILED' };

    expect(await send(client, id, { content: ' \t  ' })).toEqual(invalid);
    expect(await send(client, id, { content: '   ', isInternalNote: true })).toEqual(invalid);
    const stored = await sharedDb().select().from(messages).where(eq(messages.conversationId, id));
    expect(stored).toEqual([]);
  });

  it('a duplicate clientId over the socket returns the stored message and publishes once', async () => {
    const { organizationId, membershipId, client } = await setup();
    const id = await seedConversation(organizationId, assigned(membershipId));
    expect(await openConversation(client, id)).toEqual({ ok: true });
    const received = collect(client, 'message:new');
    const clientId = uuidv7();

    const first = await send(client, id, { content: 'Once', clientId });
    const second = await send(client, id, { content: 'Once', clientId });
    await pause(150);

    expect(first).toMatchObject({ ok: true });
    expect(second).toEqual(first);
    expect(received).toHaveLength(1);
    const stored = await sharedDb().select().from(messages).where(eq(messages.conversationId, id));
    expect(stored).toHaveLength(1);
  });

  it('a reply on a conversation not assigned to the caller answers FORBIDDEN and a note is stored', async () => {
    const { organizationId, client } = await setup();
    const id = await seedConversation(organizationId, { status: 'waiting' });

    expect(await send(client, id)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await send(client, id, { isInternalNote: true })).toMatchObject({ ok: true });
  });

  it('RN-16 a message to a closed conversation answers CONVERSATION_CLOSED', async () => {
    const { organizationId, client } = await setup();
    const id = await seedConversation(organizationId, { status: 'closed', closedAt: new Date() });

    expect(await send(client, id, { isInternalNote: true })).toEqual({
      ok: false,
      code: 'CONVERSATION_CLOSED',
    });
  });

  it('SEG-01 a message to another organization conversation answers NOT_FOUND', async () => {
    const { client } = await setup();
    const outsider = await signUp(server.app);
    const foreign = await seedConversation(outsider.body.organization.id, { status: 'waiting' });

    expect(await send(client, foreign, { isInternalNote: true })).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
    const stored = await sharedDb()
      .select()
      .from(messages)
      .where(eq(messages.conversationId, foreign));
    expect(stored).toEqual([]);
  });

  it('SEG-01 a reply is refused once the conversation is no longer assigned to the caller', async () => {
    const { organizationId, membershipId, client } = await setup();
    const id = await seedConversation(organizationId, assigned(membershipId));
    expect(await send(client, id)).toMatchObject({ ok: true });
    await sharedDb()
      .update(conversations)
      .set({ assignedTo: null })
      .where(eq(conversations.id, id));

    expect(await send(client, id)).toEqual({ ok: false, code: 'FORBIDDEN' });
  });

  it('SEG-01 a member removed while connected answers NOT_FOUND on the socket and REST, not trusting the cached role', async () => {
    const { owner, organizationId, membershipId, client } = await setup();
    const id = await seedConversation(organizationId, assigned(membershipId));
    await sharedDb().delete(memberships).where(eq(memberships.id, membershipId));

    expect(await send(client, id, { isInternalNote: true })).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
    const rest = await request(server.app)
      .post(`/api/orgs/${organizationId}/conversations/${id}/messages`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .send({ content: 'x', isInternalNote: true, clientId: 'removed-1' });
    expect(rest.status).toBe(404);
  });

  it('SEG-16 the sixty-first message in a minute answers RATE_LIMITED across REST and socket', async () => {
    const { owner, organizationId, client } = await setup();
    const id = await seedConversation(organizationId, { status: 'waiting' });
    const half = STAFF_MESSAGE_RATE_LIMIT.limit / 2;

    for (let index = 0; index < half; index += 1) {
      const rest = await request(server.app)
        .post(`/api/orgs/${organizationId}/conversations/${id}/messages`)
        .set('Origin', webOrigin)
        .set('Cookie', owner.cookie)
        .send({ content: 'n', isInternalNote: true, clientId: `rest-${String(index)}` });
      expect(rest.status).toBe(201);
    }
    for (let index = 0; index < half; index += 1) {
      expect(await send(client, id, { isInternalNote: true })).toMatchObject({ ok: true });
    }

    expect(await send(client, id, { isInternalNote: true })).toEqual({
      ok: false,
      code: 'RATE_LIMITED',
    });
    const rest = await request(server.app)
      .post(`/api/orgs/${organizationId}/conversations/${id}/messages`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .send({ content: 'n', isInternalNote: true, clientId: 'rest-over' });
    expect(rest.status).toBe(429);
  });
});
