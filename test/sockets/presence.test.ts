import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import type { Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/config/logger.js';
import { memberships, type Role } from '../../src/database/schema/index.js';
import { createPresenceService } from '../../src/modules/presence/index.js';
import { createLateBoundRealtimeHub } from '../../src/sockets/index.js';
import { sharedDb } from '../fixtures/app.js';
import { signUp } from '../helpers/auth.js';
import { only } from '../helpers/rows.js';
import { addMember } from '../helpers/staff-members.js';
import {
  collect,
  dropTransport,
  emitWithAck,
  joinOrganization,
  startSocketServerOn,
  type SocketTestServer,
} from '../helpers/socket-harness.js';
import { PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import { pause, waitUntil } from '../helpers/waiting.js';
import { seedVisitorSession } from '../helpers/widget-public-rows.js';

let server: SocketTestServer;
let presence: ReturnType<typeof createPresenceService>;

beforeAll(async () => {
  const relay = createLateBoundRealtimeHub();
  presence = createPresenceService({
    db: sharedDb(),
    clock: () => new Date(),
    realtime: relay,
    logger: createLogger({ level: 'silent' }),
  });
  server = await startSocketServerOn(sharedDb(), () => new Date(), { presence });
  relay.bind(server.hub);
  server.staffPort.bind(presence.socketHandlers);
}, PGLITE_TIMEOUT_MS);

afterAll(async () => {
  await server.close();
});

const membershipOf = async (organizationId: string, userId: string) =>
  only(
    await sharedDb()
      .select()
      .from(memberships)
      .where(and(eq(memberships.organizationId, organizationId), eq(memberships.userId, userId))),
  );

const joined = async (cookie: string, orgId: string): Promise<Socket> => {
  const client = server.connect(cookie);
  expect(await server.settle(client)).toBe('connected');
  expect(await joinOrganization(client, orgId)).toEqual({ ok: true });
  return client;
};

const listPresence = (orgId: string, cookie: string) =>
  request(server.app).get(`/api/orgs/${orgId}/presence`).set('Cookie', cookie);

describe('staff presence over sockets', () => {
  it('RF-HUM-07 joining an organization makes the member online for the organization room', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await addMember(server.app, orgId, 'agent');
    const agentMembership = await membershipOf(orgId, agent.body.user.id);
    const watcher = await joined(owner.cookie, orgId);
    const updates = collect(watcher, 'presence:update');

    await joined(agent.cookie, orgId);

    await waitUntil(() => updates.length === 1);
    expect(updates).toEqual([{ membershipId: agentMembership.id, status: 'online' }]);
    const stored = await membershipOf(orgId, agent.body.user.id);
    expect(stored.lastSeenAt).toBeInstanceOf(Date);
  });

  it('RF-HUM-07 presence:set away is stored, broadcast and listed', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const ownerMembership = await membershipOf(orgId, owner.body.user.id);
    const client = await joined(owner.cookie, orgId);
    const updates = collect(client, 'presence:update');

    const ack = await emitWithAck(client, 'presence:set', { status: 'away' });

    expect(ack).toEqual({ ok: true });
    await waitUntil(() => updates.length === 1);
    expect(updates).toEqual([{ membershipId: ownerMembership.id, status: 'away' }]);
    expect((await membershipOf(orgId, owner.body.user.id)).presence).toBe('away');
    const response = await listPresence(orgId, owner.cookie);
    expect(response.body).toMatchObject({
      items: [{ membershipId: ownerMembership.id, status: 'away' }],
    });
  });

  it('RF-HUM-07 presence:set answers VALIDATION_FAILED for offline and unknown statuses', async () => {
    const owner = await signUp(server.app);
    const client = await joined(owner.cookie, owner.body.organization.id);

    const offline = await emitWithAck(client, 'presence:set', { status: 'offline' });
    const unknown = await emitWithAck(client, 'presence:set', { status: 'busy' });

    expect(offline).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
    expect(unknown).toEqual({ ok: false, code: 'VALIDATION_FAILED' });
  });

  it('RF-HUM-07 a dropped socket keeps the member listed as online during the grace period', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const client = await joined(owner.cookie, orgId);
    await waitUntil(() => presence.countOnlineMembers(orgId) === 1);

    await dropTransport(client);
    await pause(100);

    expect(presence.countOnlineMembers(orgId)).toBe(1);
    const response = await listPresence(orgId, owner.cookie);
    expect(response.body).toMatchObject({ items: [{ status: 'online' }] });
  });

  it('RF-HUM-07 GET presence lists members without sockets as offline for every role', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const roles: Role[] = ['admin', 'agent'];
    const members = await Promise.all(roles.map((role) => addMember(server.app, orgId, role)));

    const responses = await Promise.all(
      [owner, ...members].map((account) => listPresence(orgId, account.cookie)),
    );

    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        items: [{ status: 'offline' }, { status: 'offline' }, { status: 'offline' }],
      });
    }
  });

  it('RN-18 presence updates never reach visitor sockets', async () => {
    const owner = await signUp(server.app);
    const visitor = await seedVisitorSession(sharedDb(), new Date(), {});
    const visitorClient = server.connectVisitor({
      token: visitor.token,
      publicKey: visitor.publicKey,
    });
    expect(await server.settle(visitorClient)).toBe('connected');
    const received = collect(visitorClient, 'presence:update');

    await joined(owner.cookie, owner.body.organization.id);
    await pause(150);

    expect(received).toEqual([]);
  });
});
