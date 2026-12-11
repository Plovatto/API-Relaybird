import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { ASSIGNED_CONVERSATIONS_LIMIT } from '../../../src/config/conversations.js';
import {
  conversations,
  memberships,
  messages,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { insertConversation } from '../../helpers/inbox-rows.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';

const spy = createRealtimeSpy();

let app: ReturnType<typeof buildTestApp>;
let owner: TestAccount;

beforeAll(async () => {
  app = buildTestApp({ realtime: spy.realtime });
  owner = await createAccount(app);
});

interface Member extends TestAccount {
  membershipId: string;
}

const addAgent = async (role: Role = 'agent', displayName?: string): Promise<Member> => {
  const account = await createAccount(app, owner.organizationId, role);
  const row = only(
    await sharedDb()
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, owner.organizationId),
          eq(memberships.userId, account.userId),
        ),
      ),
  );
  if (displayName !== undefined) {
    await sharedDb().update(memberships).set({ displayName }).where(eq(memberships.id, row.id));
  }
  return { ...account, membershipId: row.id };
};

const act = (
  member: TestAccount,
  conversationId: string,
  action: 'claim' | 'release' | 'return-to-ai' | 'close',
) =>
  request(app)
    .post(`/api/orgs/${member.organizationId}/conversations/${conversationId}/${action}`)
    .set('Origin', webOrigin)
    .set('Cookie', member.cookie);

const rowOf = async (conversationId: string) =>
  only(await sharedDb().select().from(conversations).where(eq(conversations.id, conversationId)));

const systemMessagesOf = async (conversationId: string) =>
  sharedDb()
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.authorType, 'system')));

const codeOf = (body: unknown): string => (body as { code: string }).code;

const waiting = () =>
  insertConversation(owner.organizationId, { status: 'waiting', handoffAt: new Date() });

const assignedTo = (membershipId: string) =>
  insertConversation(owner.organizationId, {
    status: 'assigned',
    assignedTo: membershipId,
    assignedAt: new Date(),
  });

describe('claim', () => {
  it('RF-HUM-02 claim assigns the conversation, stores agent_joined and tells the visitor the agent first name', async () => {
    const agent = await addAgent('agent', 'Ana Souza');
    const id = await waiting();

    const response = await act(agent, id, 'claim');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      conversation: {
        id,
        status: 'assigned',
        assignee: { membershipId: agent.membershipId, displayName: 'Ana Souza' },
      },
    });
    const [announcement] = await systemMessagesOf(id);
    expect(announcement).toMatchObject({
      content: 'agent_joined',
      authorMembershipId: agent.membershipId,
    });
    const { visitorId } = await rowOf(id);
    expect(spy.visitorEventsOf(visitorId, 'conversation:status')).toContainEqual({
      status: 'assigned',
      agentName: 'Ana',
    });
    expect(spy.visitorEventsOf(visitorId, 'message:new')).toContainEqual(
      expect.objectContaining({ authorType: 'system', authorName: 'Ana', content: 'agent_joined' }),
    );
  });

  it('RN-15 two agents claiming at once: only one wins and the other gets CONVERSATION_ALREADY_ASSIGNED', async () => {
    const [first, second] = [await addAgent(), await addAgent()];
    const id = await waiting();

    const responses = await Promise.all([act(first, id, 'claim'), act(second, id, 'claim')]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const loser = responses.find(({ status }) => status === 409);
    expect(codeOf(loser?.body)).toBe('CONVERSATION_ALREADY_ASSIGNED');
  });

  it('RN-15 a sixth claim answers LIMIT_ASSIGNED with the limit and the count', async () => {
    const agent = await addAgent();
    for (let index = 0; index < ASSIGNED_CONVERSATIONS_LIMIT; index += 1) {
      await assignedTo(agent.membershipId);
    }

    const response = await act(agent, await waiting(), 'claim');

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      code: 'LIMIT_ASSIGNED',
      details: { limit: ASSIGNED_CONVERSATIONS_LIMIT, used: ASSIGNED_CONVERSATIONS_LIMIT },
    });
  });

  it('RN-15 parallel claims by an agent with four conversations stop at five', async () => {
    const agent = await addAgent();
    for (let index = 0; index < ASSIGNED_CONVERSATIONS_LIMIT - 1; index += 1) {
      await assignedTo(agent.membershipId);
    }
    const candidates = [await waiting(), await waiting(), await waiting()];

    const responses = await Promise.all(candidates.map((id) => act(agent, id, 'claim')));

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 422, 422]);
  });

  it('claiming an ai conversation answers INVALID_TRANSITION', async () => {
    const id = await insertConversation(owner.organizationId, { status: 'ai' });

    const response = await act(await addAgent(), id, 'claim');

    expect(response.status).toBe(400);
    expect(codeOf(response.body)).toBe('INVALID_TRANSITION');
  });

  it('claiming a closed one answers CONVERSATION_CLOSED', async () => {
    const id = await insertConversation(owner.organizationId, {
      status: 'closed',
      closedAt: new Date(),
      closedBy: 'visitor',
    });

    const response = await act(await addAgent(), id, 'claim');

    expect(response.status).toBe(409);
    expect(codeOf(response.body)).toBe('CONVERSATION_CLOSED');
  });
});

describe('release, return to AI and close', () => {
  it('RN-14 return to AI from waiting answers INVALID_TRANSITION', async () => {
    const response = await act(await addAgent(), await waiting(), 'return-to-ai');

    expect(response.status).toBe(400);
    expect(codeOf(response.body)).toBe('INVALID_TRANSITION');
  });

  it('RF-HUM-06 every staff transition stores its system message with its author', async () => {
    const agent = await addAgent('agent', 'Ana Souza');
    const cases = [
      { action: 'release', status: 'waiting', key: 'released_to_queue' },
      { action: 'return-to-ai', status: 'ai', key: 'returned_to_ai' },
      { action: 'close', status: 'closed', key: 'closed_by_agent' },
    ] as const;

    for (const { action, status, key } of cases) {
      const id = await assignedTo(agent.membershipId);
      const before = (await rowOf(id)).lastMessageAt;

      const response = await act(agent, id, action);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ conversation: { id, status } });
      const [announcement] = await systemMessagesOf(id);
      expect(announcement).toMatchObject({ content: key, authorMembershipId: agent.membershipId });
      expect((await rowOf(id)).lastMessageAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    }
  });

  it('close records the agent as the closer', async () => {
    const agent = await addAgent();
    const id = await assignedTo(agent.membershipId);

    await act(agent, id, 'close');

    expect(await rowOf(id)).toMatchObject({ status: 'closed', closedBy: 'agent' });
  });

  it("SEG-02 an agent cannot release or close another agent's conversation and an admin can", async () => {
    const [assignee, other, admin] = [await addAgent(), await addAgent(), await addAgent('admin')];
    const id = await assignedTo(assignee.membershipId);

    const denied = await Promise.all([act(other, id, 'release'), act(other, id, 'close')]);
    const returned = await act(other, id, 'return-to-ai');

    expect([...denied, returned].map(({ status }) => status)).toEqual([403, 403, 403]);
    expect(codeOf(returned.body)).toBe('FORBIDDEN');
    expect((await rowOf(id)).status).toBe('assigned');
    expect((await act(admin, id, 'release')).status).toBe(200);
  });

  it('any member closes an ai or waiting conversation', async () => {
    const agent = await addAgent();
    const ai = await insertConversation(owner.organizationId, { status: 'ai' });

    const responses = [await act(agent, ai, 'close'), await act(agent, await waiting(), 'close')];

    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
  });

  it('release works with handoff disabled', async () => {
    const agent = await addAgent();
    const id = await assignedTo(agent.membershipId);

    expect((await act(agent, id, 'release')).status).toBe(200);
  });

  it('RN-17 the visitor system message shows only the agent first name', async () => {
    const agent = await addAgent('agent', 'Ana Souza');
    const id = await assignedTo(agent.membershipId);

    await act(agent, id, 'release');

    const { visitorId } = await rowOf(id);
    const payloads = spy.visitorEventsOf(visitorId, 'message:new');
    expect(payloads).toContainEqual(
      expect.objectContaining({ content: 'released_to_queue', authorName: 'Ana' }),
    );
    expect(JSON.stringify(payloads)).not.toContain('Souza');
    expect(spy.visitorEventsOf(visitorId, 'conversation:status')).toContainEqual({
      status: 'waiting',
    });
  });

  it('each transition publishes the upsert with its change and the system message to the conversation room', async () => {
    const agent = await addAgent();
    const id = await waiting();

    await act(agent, id, 'claim');
    await act(agent, id, 'close');

    const changes = spy
      .publishedTo(owner.organizationId)
      .map(({ payload }) => payload as { id: string; change: string })
      .filter((payload) => payload.id === id)
      .map(({ change }) => change);
    expect(changes).toEqual(['assigned', 'closed']);
    expect(spy.conversationEventsOf(id, 'message:new')).toMatchObject([
      { authorType: 'system', content: 'agent_joined' },
      { authorType: 'system', content: 'closed_by_agent' },
    ]);
  });
});
