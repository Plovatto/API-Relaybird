import request from 'supertest';
import type { Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_ACTIVE_SESSIONS } from '../../src/config/session.js';
import { memberships, type Role } from '../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../fixtures/app.js';
import { releaseOwnedOrganization, sessionCookie, signUp, TEST_PASSWORD } from '../helpers/auth.js';
import { buildMembership } from '../helpers/identity-rows.js';
import { startSocketServer, type SocketTestServer } from '../helpers/socket-server.js';
import { collect, emitWithAck } from '../helpers/socket-harness.js';
import { pause, waitUntil } from '../helpers/waiting.js';

type Actor = Awaited<ReturnType<typeof signUp>>;

let server: SocketTestServer;

beforeAll(async () => {
  server = await startSocketServer();
});

afterAll(async () => {
  await server.close();
});

const connected = async (cookie: string) => {
  const client = server.connect(cookie);
  expect(await server.settle(client)).toBe('connected');
  return client;
};

const joined = async (cookie: string, orgId: string) => {
  const client = await connected(cookie);
  expect(await emitWithAck(client, 'org:join', { orgId })).toEqual({ ok: true });
  return client;
};

const memberOf = async (organizationId: string, role: Role) => {
  const member = await signUp(server.app);
  const membership = buildMembership(organizationId, member.body.user.id, role);
  await sharedDb().insert(memberships).values(membership);
  return { ...member, membershipId: membership.id };
};

const login = async (actor: Actor) => {
  const response = await request(server.app)
    .post('/api/auth/login')
    .set('Origin', webOrigin)
    .send({ email: actor.body.user.email, password: TEST_PASSWORD });
  return sessionCookie(response).split(';')[0] ?? '';
};

const withOrigin = (call: request.Test, cookie: string) =>
  call.set('Origin', webOrigin).set('Cookie', cookie);

interface SessionItem {
  id: string;
  current: boolean;
}

const otherSessionId = async (cookie: string): Promise<string> => {
  const response = await request(server.app).get('/api/me/sessions').set('Cookie', cookie);
  const items = (response.body as { items: SessionItem[] }).items;
  return items.find((item) => !item.current)?.id ?? '';
};

const staysConnected = async (client: Socket) => {
  await pause(50);
  return client.connected;
};

describe('session revocation drops sockets', () => {
  it('SEG-04 a revoked session drops its socket on logout', async () => {
    const user = await signUp(server.app);
    const client = await connected(user.cookie);

    await withOrigin(request(server.app).post('/api/auth/logout'), user.cookie);

    await waitUntil(() => !client.connected);
  });

  it('SEG-04 a revoked session drops its socket on DELETE /api/me/sessions/:id and keeps the others', async () => {
    const user = await signUp(server.app);
    const second = await login(user);
    const current = await connected(user.cookie);
    const revoked = await connected(second);

    const response = await withOrigin(
      request(server.app).delete(`/api/me/sessions/${await otherSessionId(user.cookie)}`),
      user.cookie,
    );

    expect(response.status).toBe(204);
    await waitUntil(() => !revoked.connected);
    expect(current.connected).toBe(true);
  });

  it('SEG-04 DELETE /api/me/sessions drops every other session socket and keeps the current one', async () => {
    const user = await signUp(server.app);
    const current = await connected(user.cookie);
    const others = await Promise.all(
      [login(user), login(user)].map(async (c) => connected(await c)),
    );

    const response = await withOrigin(request(server.app).delete('/api/me/sessions'), user.cookie);

    expect(response.status).toBe(204);
    await waitUntil(() => others.every((client) => !client.connected));
    expect(current.connected).toBe(true);
  });

  it('SEG-04 a failed revocation leaves the socket connected', async () => {
    const user = await signUp(server.app);
    const client = await connected(user.cookie);

    const response = await withOrigin(
      request(server.app).delete('/api/me/sessions/0197a1c2-0000-7000-8000-000000000000'),
      user.cookie,
    );

    expect(response.status).toBe(404);
    expect(await staysConnected(client)).toBe(true);
  });

  it('SEG-04 password recovery drops the sockets of the revoked sessions', async () => {
    const user = await signUp(server.app);
    const [code = ''] = user.body.recoveryCodes;
    const client = await connected(user.cookie);

    const response = await request(server.app)
      .post('/api/auth/recover')
      .set('Origin', webOrigin)
      .send({ email: user.body.user.email, code, newPassword: 'Another-Strong-Pass-77' });

    expect(response.status).toBe(200);
    await waitUntil(() => !client.connected);
  });

  it('SEG-04 password change drops the sockets of the revoked sessions', async () => {
    const user = await signUp(server.app);
    const current = await connected(user.cookie);
    const other = await connected(await login(user));

    const response = await withOrigin(
      request(server.app).post('/api/me/password'),
      user.cookie,
    ).send({
      currentPassword: TEST_PASSWORD,
      newPassword: 'Another-Strong-Pass-77',
    });

    expect(response.status).toBe(200);
    await waitUntil(() => !current.connected && !other.connected);
  });

  it('SEG-04 a rejected password change leaves the socket connected', async () => {
    const user = await signUp(server.app);
    const client = await connected(user.cookie);

    const response = await withOrigin(
      request(server.app).post('/api/me/password'),
      user.cookie,
    ).send({
      currentPassword: 'not-the-password-1',
      newPassword: 'Another-Strong-Pass-77',
    });

    expect(response.status).toBe(401);
    expect(await staysConnected(client)).toBe(true);
  });

  it('SEG-04 sockets of sessions evicted by the session limit are disconnected', async () => {
    const user = await signUp(server.app);
    const oldest = await connected(user.cookie);
    for (let session = 0; session < MAX_ACTIVE_SESSIONS - 2; session += 1) {
      await login(user);
    }
    const newest = await connected(await login(user));
    expect(oldest.connected).toBe(true);

    await login(user);

    await waitUntil(() => !oldest.connected);
    expect(await staysConnected(newest)).toBe(true);
  });

  it('SEG-04 a failed recovery leaves the socket connected', async () => {
    const user = await signUp(server.app);
    const client = await connected(user.cookie);

    const response = await request(server.app)
      .post('/api/auth/recover')
      .set('Origin', webOrigin)
      .send({
        email: user.body.user.email,
        code: 'AAAA-BBBB-CCCC',
        newPassword: 'Another-Strong-Pass-77',
      });

    expect(response.status).toBe(401);
    expect(await staysConnected(client)).toBe(true);
  });

  it('RF-AUTH-10 account deletion drops the sockets of the user', async () => {
    const owner = await signUp(server.app);
    const member = await memberOf(owner.body.organization.id, 'agent');
    await releaseOwnedOrganization(member);
    const client = await connected(member.cookie);
    const second = await connected(await login(member));

    const response = await withOrigin(request(server.app).delete('/api/me'), member.cookie).send({
      password: TEST_PASSWORD,
    });

    expect(response.status).toBe(204);
    await waitUntil(() => !client.connected && !second.connected);
  });
});

describe('member removal detaches sockets', () => {
  it('RF-ORG-07 a removed member receives member:removed and no further events of that organization', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await memberOf(orgId, 'agent');
    const bystander = await memberOf(orgId, 'agent');
    const agentClient = await joined(agent.cookie, orgId);
    const bystanderClient = await joined(bystander.cookie, orgId);
    const removedEvents = collect(agentClient, 'member:removed');
    const bystanderRemoved = collect(bystanderClient, 'member:removed');
    const agentProbes = collect(agentClient, 'probe');
    const bystanderProbes = collect(bystanderClient, 'probe');

    const response = await withOrigin(
      request(server.app).delete(`/api/orgs/${orgId}/members/${agent.membershipId}`),
      owner.cookie,
    );

    expect(response.status).toBe(204);
    await waitUntil(() => removedEvents.length === 1);
    expect(removedEvents).toEqual([{ orgId }]);
    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });
    await waitUntil(() => bystanderProbes.length === 1);
    expect(agentProbes).toEqual([]);
    expect(bystanderRemoved).toEqual([]);
    expect(agentClient.connected).toBe(true);
  });

  it('RF-ORG-08 leaving detaches the member sockets', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const admin = await memberOf(orgId, 'admin');
    const first = await joined(admin.cookie, orgId);
    const second = await joined(await login(admin), orgId);
    const removedEvents = [collect(first, 'member:removed'), collect(second, 'member:removed')];
    const probes = [collect(first, 'probe'), collect(second, 'probe')];

    const response = await withOrigin(
      request(server.app).post(`/api/orgs/${orgId}/members/me/leave`),
      admin.cookie,
    );

    expect(response.status).toBe(204);
    await waitUntil(() => removedEvents.every((events) => events.length === 1));
    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });
    await pause(100);
    expect(probes).toEqual([[], []]);
  });

  it('RF-ORG-07 nothing is emitted when the removal is refused', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const admin = await memberOf(orgId, 'admin');
    const other = await memberOf(orgId, 'admin');
    const otherClient = await joined(other.cookie, orgId);
    const removedEvents = collect(otherClient, 'member:removed');
    const probes = collect(otherClient, 'probe');

    const response = await withOrigin(
      request(server.app).delete(`/api/orgs/${orgId}/members/${other.membershipId}`),
      admin.cookie,
    );

    expect(response.status).toBe(403);
    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });
    await waitUntil(() => probes.length === 1);
    expect(removedEvents).toEqual([]);
  });

  it('RF-ORG-10 deleting the organization empties its room', async () => {
    const owner = await signUp(server.app);
    const orgId = owner.body.organization.id;
    const agent = await memberOf(orgId, 'agent');
    const ownerClient = await joined(owner.cookie, orgId);
    const agentClient = await joined(agent.cookie, orgId);
    const probes = [collect(ownerClient, 'probe'), collect(agentClient, 'probe')];

    const response = await withOrigin(
      request(server.app).delete(`/api/orgs/${orgId}`),
      owner.cookie,
    ).send({ name: owner.body.organization.name, password: TEST_PASSWORD });

    expect(response.status).toBe(204);
    server.hub.publishToOrganization(orgId, 'probe', { n: 1 });
    await pause(100);
    expect(probes).toEqual([[], []]);
  });
});

describe('without a bound hub', () => {
  it('SEG-04 revocation still succeeds when no hub is injected', async () => {
    const app = buildTestApp();
    const user = await signUp(app);

    const response = await withOrigin(request(app).post('/api/auth/logout'), user.cookie);

    expect(response.status).toBe(204);
  });
});
