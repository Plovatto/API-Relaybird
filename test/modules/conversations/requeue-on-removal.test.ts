import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { conversations, memberships, messages } from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import {
  createAccount,
  releaseOwnedOrganization,
  signUp,
  TEST_PASSWORD,
  type TestAccount,
} from '../../helpers/auth.js';
import { buildMembership } from '../../helpers/identity-rows.js';
import { insertConversation, membershipIdOf } from '../../helpers/inbox-rows.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';

const spy = createRealtimeSpy();

let app: ReturnType<typeof buildTestApp>;
let owner: TestAccount;

beforeAll(async () => {
  app = buildTestApp({ realtime: spy.realtime });
  owner = await createAccount(app);
});

const addAgentWithConversation = async () => {
  const agent = await createAccount(app, owner.organizationId, 'agent');
  const membershipId = await membershipIdOf(agent.userId);
  const conversationId = await insertConversation(owner.organizationId, {
    status: 'assigned',
    assignedTo: membershipId,
    assignedAt: new Date(),
  });
  return { agent, membershipId, conversationId };
};

const rowOf = async (id: string) =>
  only(await sharedDb().select().from(conversations).where(eq(conversations.id, id)));

const expectRequeued = async (conversationId: string) => {
  expect(await rowOf(conversationId)).toMatchObject({ status: 'waiting', assignedTo: null });
  const stored = await sharedDb()
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.authorType, 'system')));
  expect(stored).toMatchObject([{ content: 'requeued_member_removed' }]);
};

describe('requeue when a member goes away', () => {
  it('RF-ORG-07 removing a member returns their conversations to the queue in the same transaction', async () => {
    const { membershipId, conversationId } = await addAgentWithConversation();

    const response = await request(app)
      .delete(`/api/orgs/${owner.organizationId}/members/${membershipId}`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie);

    expect(response.status).toBe(204);
    await expectRequeued(conversationId);
    const { visitorId } = await rowOf(conversationId);
    expect(spy.visitorEventsOf(visitorId, 'conversation:status')).toContainEqual({
      status: 'waiting',
    });
  });

  it('RF-ORG-07 leaving the organization returns the conversations to the queue', async () => {
    const { agent, conversationId } = await addAgentWithConversation();

    const response = await request(app)
      .post(`/api/orgs/${owner.organizationId}/members/me/leave`)
      .set('Origin', webOrigin)
      .set('Cookie', agent.cookie);

    expect(response.status).toBe(204);
    await expectRequeued(conversationId);
  });

  it('RF-AUTH-10 deleting the account returns the conversations to the queue', async () => {
    const account = await signUp(app);
    await releaseOwnedOrganization(account);
    const membership = buildMembership(owner.organizationId, account.body.user.id, 'agent');
    await sharedDb().insert(memberships).values(membership);
    const conversationId = await insertConversation(owner.organizationId, {
      status: 'assigned',
      assignedTo: membership.id,
      assignedAt: new Date(),
    });

    const response = await request(app)
      .delete('/api/me')
      .set('Origin', webOrigin)
      .set('Cookie', account.cookie)
      .send({ password: TEST_PASSWORD });

    expect(response.status).toBe(204);
    await expectRequeued(conversationId);
    expect(
      await sharedDb()
        .select()
        .from(memberships)
        .where(eq(memberships.userId, account.body.user.id)),
    ).toEqual([]);
  });

  it('RF-ORG-07 a failed removal leaves the conversations assigned', async () => {
    const { membershipId, conversationId, agent } = await addAgentWithConversation();

    const response = await request(app)
      .delete(`/api/orgs/${owner.organizationId}/members/${membershipId}`)
      .set('Origin', webOrigin)
      .set('Cookie', agent.cookie);

    expect(response.status).toBe(403);
    expect(await rowOf(conversationId)).toMatchObject({
      status: 'assigned',
      assignedTo: membershipId,
    });
  });

  it('RF-ORG-07 a refused removal publishes nothing', async () => {
    const { membershipId, conversationId, agent } = await addAgentWithConversation();
    const before = spy.events.length;

    const response = await request(app)
      .delete(`/api/orgs/${owner.organizationId}/members/${membershipId}`)
      .set('Origin', webOrigin)
      .set('Cookie', agent.cookie);

    expect(response.status).toBe(403);
    expect(spy.events.slice(before)).toEqual([]);
    expect((await rowOf(conversationId)).status).toBe('assigned');
  });
});
