import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import type { Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memberships, organizations, type Role } from '../../src/database/schema/index.js';
import { SESSION_ABSOLUTE_TTL_MS } from '../../src/config/session.js';
import { sharedDb, webOrigin } from '../fixtures/app.js';
import { signUp } from '../helpers/auth.js';
import { buildMembership, buildOrganization } from '../helpers/identity-rows.js';
import { startSocketServer, type SocketTestServer } from '../helpers/socket-server.js';
import { collect, dropTransport, emitWithAck } from '../helpers/socket-harness.js';
import { pause, waitUntil } from '../helpers/waiting.js';

type Actor = Awaited<ReturnType<typeof signUp>>;

let now = new Date();
let server: SocketTestServer;

beforeAll(async () => {
  server = await startSocketServer(() => now);
});

afterAll(async () => {
  await server.close();
});

const connected = async (cookie: string, options?: { reconnection?: boolean }) => {
  const client = server.connect(cookie, options);
  expect(await server.settle(client)).toBe('connected');
  return client;
};

const join = (client: Socket, orgId: string) => emitWithAck(client, 'org:join', { orgId });

const memberOf = async (organizationId: string, role: Role) => {
  const member = await signUp(server.app);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organizationId, member.body.user.id, role));
  return member;
};

const extraOrganization = async (owner: Actor) => {
  const organization = buildOrganization();
  await sharedDb().insert(organizations).values(organization);
  await sharedDb()
    .insert(memberships)
    .values(buildMembership(organization.id, owner.body.user.id, 'owner'));
  return organization.id;
};

describe('/staff handshake', () => {
  it('SEG-05 a handshake from another Origin is refused', async () => {
    const user = await signUp(server.app);

    const client = server.connect(user.cookie, { origin: 'http://evil.example' });

    expect(await server.settle(client)).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('SEG-05 a handshake without an Origin is refused', async () => {
    const user = await signUp(server.app);

    const client = server.connect(user.cookie, { origin: null });

    expect(await server.settle(client)).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('SEG-04 a handshake without a session or with an unknown session is refused', async () => {
    expect(await server.settle(server.connect(undefined))).toBe('UNAUTHENTICATED');
    expect(await server.settle(server.connect('rb_session=not-a-real-token'))).toBe(
      'UNAUTHENTICATED',
    );
  });

  it('SEG-04 a handshake with a revoked session is refused', async () => {
    const user = await signUp(server.app);
    await request(server.app)
      .post('/api/auth/logout')
      .set('Origin', webOrigin)
      .set('Cookie', user.cookie);

    expect(await server.settle(server.connect(user.cookie))).toBe('UNAUTHENTICATED');
  });

  it('SEG-04 a handshake with an expired session is refused', async () => {
    const user = await signUp(server.app);
    const original = now;
    now = new Date(original.getTime() + SESSION_ABSOLUTE_TTL_MS + 1000);

    try {
      expect(await server.settle(server.connect(user.cookie))).toBe('UNAUTHENTICATED');
    } finally {
      now = original;
    }
  });

  it('SEG-16 the 11th connection of one user is refused', async () => {
    const user = await signUp(server.app);
    for (let index = 0; index < 10; index += 1) await connected(user.cookie);

    expect(await server.settle(server.connect(user.cookie))).toBe('RATE_LIMITED');
  });
});

describe('org:join', () => {
  it('RF-DOC-07 a member and an agent join their organization and receive its events', async () => {
    const owner = await signUp(server.app);
    const agent = await memberOf(owner.body.organization.id, 'agent');
    const orgId = owner.body.organization.id;
    const ownerClient = await connected(owner.cookie);
    const agentClient = await connected(agent.cookie);
    const ownerEvents = collect(ownerClient, 'probe');
    const agentEvents = collect(agentClient, 'probe');

    expect(await join(ownerClient, orgId)).toEqual({ ok: true });
    expect(await join(agentClient, orgId)).toEqual({ ok: true });
    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });

    await waitUntil(() => ownerEvents.length === 1 && agentEvents.length === 1);
    expect(ownerEvents).toEqual([{ n: 1 }]);
  });

  it('SEG-01 joining another organization answers NOT_FOUND and the socket receives none of its events', async () => {
    const owner = await signUp(server.app);
    const outsider = await signUp(server.app);
    const client = await connected(outsider.cookie);
    const events = collect(client, 'probe');

    const ack = await join(client, owner.body.organization.id);
    server.hub.publishToOrganization(owner.body.organization.id, 'probe', { secret: true });
    await pause(150);

    expect(ack).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(events).toEqual([]);
  });

  it('SEG-01 a deleted organization answers NOT_FOUND', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    await sharedDb()
      .update(organizations)
      .set({ deletedAt: new Date() })
      .where(eq(organizations.id, orgId));
    const client = await connected(owner.cookie);

    expect(await join(client, orgId)).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('joining organization B leaves the room of organization A', async () => {
    const owner = await signUp(server.app);
    const orgA = owner.body.organization.id;
    const orgB = await extraOrganization(owner);
    const client = await connected(owner.cookie);
    const events = collect(client, 'probe');

    await join(client, orgA);
    await join(client, orgB);
    server.hub.publishToOrganization(orgA, 'probe', { org: 'A' });
    server.hub.publishToOrganization(orgB, 'probe', { org: 'B' });

    await waitUntil(() => events.length > 0);
    await pause(150);
    expect(events).toEqual([{ org: 'B' }]);
  });

  it('an invalid payload answers VALIDATION_FAILED', async () => {
    const user = await signUp(server.app);
    const client = await connected(user.cookie);

    expect(await emitWithAck(client, 'org:join', { orgId: 'nope' })).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
    expect(await emitWithAck(client, 'org:join', undefined)).toEqual({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });

  it('more than 30 events per minute answer RATE_LIMITED', async () => {
    const user = await signUp(server.app);
    const client = await connected(user.cookie);
    const acks: unknown[] = [];
    for (let index = 0; index < 31; index += 1) {
      acks.push(await emitWithAck(client, 'org:join', { orgId: 'nope' }));
    }

    expect(acks.slice(0, 30)).not.toContainEqual({ ok: false, code: 'RATE_LIMITED' });
    expect(acks[30]).toEqual({ ok: false, code: 'RATE_LIMITED' });
  });

  it('SEG-01 a recovered connection re-checks the membership of its organization room', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await memberOf(orgId, 'agent');
    const client = await connected(agent.cookie, { reconnection: true });
    const events = collect(client, 'probe');
    await join(client, orgId);
    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });
    await waitUntil(() => events.length === 1);

    await sharedDb()
      .delete(memberships)
      .where(
        and(eq(memberships.organizationId, orgId), eq(memberships.userId, agent.body.user.id)),
      );
    const reconnected = new Promise<void>((resolve) => {
      client.once('disconnect', () => {
        client.once('connect', () => {
          resolve();
        });
      });
    });
    client.io.engine.close();
    await reconnected;
    await pause(150);
    server.hub.publishToOrganization(orgId, 'probe', { n: 2 });
    await pause(150);

    expect(client.recovered).toBe(true);
    expect(events).toEqual([{ n: 1 }]);
  });

  it('SEG-04 a recovered connection re-checks the session and an expired one is refused', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const client = await connected(owner.cookie);
    const events = collect(client, 'probe');
    await join(client, orgId);
    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });
    await waitUntil(() => events.length === 1);
    await dropTransport(client);
    const original = now;
    now = new Date(original.getTime() + SESSION_ABSOLUTE_TTL_MS + 1000);

    try {
      server.hub.publishToOrganization(orgId, 'probe', { n: 2 });
      expect(await server.resume(client)).toBe('UNAUTHENTICATED');
    } finally {
      now = original;
    }
    await pause(100);
    expect(client.connected).toBe(false);
    expect(events).toEqual([{ n: 1 }]);
  });
});
