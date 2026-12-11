import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import {
  conversations,
  memberships,
  messages,
  organizations,
  usageCounters,
  type NewConversation,
  type Role,
} from '../../../src/database/schema/index.js';
import { listConversationTurns } from '../../../src/modules/conversations/messages.repository.js';
import { webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { captureLines } from '../../helpers/log-capture.js';
import { only } from '../../helpers/rows.js';
import { CHAT_NOW, setupVisitorChat } from '../../helpers/visitor-chat.js';
import { addVisitorSession } from '../../helpers/widget-public-rows.js';

const logs = captureLines();
const SECRET = 'confidential-body-7f3a';

type Chat = Awaited<ReturnType<typeof setupVisitorChat>>;

let chat: Chat;
let agent: TestAccount & { membershipId: string };

const membershipIdOf = async (userId: string): Promise<string> =>
  only(
    await chat.db
      .select()
      .from(memberships)
      .where(
        and(eq(memberships.userId, userId), eq(memberships.organizationId, chat.organizationId)),
      ),
  ).id;

const addStaff = async (role: Role = 'agent') => {
  const account = await createAccount(chat.app, chat.organizationId, role);
  return { ...account, membershipId: await membershipIdOf(account.userId) };
};

beforeAll(async () => {
  chat = await setupVisitorChat({
    logger: createLogger({ level: 'debug', destination: logs.destination }),
    visitor: { name: 'Visitor' },
  });
  agent = await addStaff();
  await chat.db
    .update(memberships)
    .set({ displayName: 'Ana Souza' })
    .where(eq(memberships.id, agent.membershipId));
});

const seedFor = async (overrides: Partial<NewConversation> = {}) => {
  const session = await addVisitorSession(chat.db, chat.organizationId, CHAT_NOW);
  const row = await chat.seedConversation(overrides, session.row.id);
  return { id: row.id, visitorId: session.row.id, token: session.token };
};

const conversationWith = async (overrides: Partial<NewConversation> = {}) =>
  (await seedFor(overrides)).id;

const assignedTo = (membershipId: string): Partial<NewConversation> => ({
  status: 'assigned',
  assignedTo: membershipId,
  assignedAt: new Date(),
});

const mine = () => conversationWith(assignedTo(agent.membershipId));

const post = (
  account: TestAccount,
  conversationId: string,
  body: Record<string, unknown>,
  organizationId = account.organizationId,
) =>
  request(chat.app)
    .post(`/api/orgs/${organizationId}/conversations/${conversationId}/messages`)
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send(body);

const reply = (conversationId: string, content = 'Hello there', clientId = uuidv7()) =>
  post(agent, conversationId, { content, isInternalNote: false, clientId });

const note = (conversationId: string, content = 'Internal remark', clientId = uuidv7()) =>
  post(agent, conversationId, { content, isInternalNote: true, clientId });

const codeOf = (body: unknown): string => (body as { code: string }).code;

describe('agent replies', () => {
  it('RF-HUM-03 a reply reaches the visitor socket with the agent first name and the conversation room in full', async () => {
    const { id, visitorId } = await seedFor(assignedTo(agent.membershipId));

    const response = await reply(id, 'We can help with that');

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      message: {
        conversationId: id,
        authorType: 'agent',
        isInternalNote: false,
        content: 'We can help with that',
        author: { membershipId: agent.membershipId, displayName: 'Ana Souza' },
      },
    });
    expect(chat.spy.conversationEventsOf(id, 'message:new')).toContainEqual(
      expect.objectContaining({
        authorType: 'agent',
        content: 'We can help with that',
        author: { membershipId: agent.membershipId, displayName: 'Ana Souza' },
      }),
    );
    expect(chat.spy.visitorEventsOf(visitorId, 'message:new')).toContainEqual(
      expect.objectContaining({
        authorType: 'agent',
        authorName: 'Ana',
        content: 'We can help with that',
      }),
    );
    const upserts = chat.spy
      .publishedTo(chat.organizationId)
      .filter(({ event }) => event === 'conversation:upsert')
      .map(({ payload }) => payload);
    expect(upserts).toContainEqual(expect.objectContaining({ id, change: 'message' }));
  });

  it('last_message_at moves', async () => {
    const id = await conversationWith({
      ...assignedTo(agent.membershipId),
      lastMessageAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    await reply(id);

    const row = only(await chat.db.select().from(conversations).where(eq(conversations.id, id)));
    expect(row.lastMessageAt.getTime()).toBeGreaterThan(new Date('2026-01-01').getTime());
  });

  it('a reply on a conversation not assigned to the caller answers FORBIDDEN', async () => {
    const other = await addStaff();
    const assignedToOther = await conversationWith(assignedTo(other.membershipId));
    const waiting = await conversationWith({ status: 'waiting' });
    const ai = await conversationWith({ status: 'ai' });

    for (const id of [assignedToOther, waiting, ai]) {
      const response = await reply(id);
      expect(response.status).toBe(403);
      expect(codeOf(response.body)).toBe('FORBIDDEN');
    }
    const owner = await addStaff('owner');
    expect((await post(owner, assignedToOther, { content: 'x', clientId: 'o1' })).status).toBe(403);
  });

  it('RN-16 a message to a closed conversation answers CONVERSATION_CLOSED', async () => {
    const id = await conversationWith({ status: 'closed', closedAt: new Date() });

    const asReply = await reply(id);
    const asNote = await note(id);

    for (const response of [asReply, asNote]) {
      expect(response.status).toBe(409);
      expect(codeOf(response.body)).toBe('CONVERSATION_CLOSED');
    }
  });

  it('RN-26 an agent message over 4,000 characters answers VALIDATION_FAILED', async () => {
    const id = await mine();

    const tooLong = await reply(id, 'a'.repeat(4001));
    const blank = await reply(id, '   ');
    const exact = await reply(id, 'a'.repeat(4000));

    expect(tooLong.status).toBe(400);
    expect(codeOf(tooLong.body)).toBe('VALIDATION_FAILED');
    expect(blank.status).toBe(400);
    expect(exact.status).toBe(201);
  });

  it('the same clientId twice stores one message and publishes once', async () => {
    const id = await mine();
    const clientId = uuidv7();

    const first = await reply(id, 'Once', clientId);
    const second = await reply(id, 'Once', clientId);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(await chat.storedMessages(id)).toHaveLength(1);
    expect(chat.spy.conversationEventsOf(id, 'message:new')).toHaveLength(1);
  });

  it('a repeated clientId after the conversation was closed returns the stored message', async () => {
    const id = await mine();
    const clientId = uuidv7();
    const first = await reply(id, 'Before closing', clientId);
    await chat.db
      .update(conversations)
      .set({ status: 'closed', closedAt: new Date() })
      .where(eq(conversations.id, id));

    const second = await reply(id, 'Before closing', clientId);
    const fresh = await reply(id, 'After closing');

    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(fresh.status).toBe(409);
    expect(await chat.storedMessages(id)).toHaveLength(1);
  });

  it('a repeated clientId after the conversation was reassigned returns the stored message', async () => {
    const other = await addStaff();
    const id = await mine();
    const clientId = uuidv7();
    const first = await reply(id, 'Before handing over', clientId);
    await chat.db
      .update(conversations)
      .set({ assignedTo: other.membershipId })
      .where(eq(conversations.id, id));

    const second = await reply(id, 'Before handing over', clientId);
    const fresh = await reply(id, 'After handing over');

    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(fresh.status).toBe(403);
    expect(await chat.storedMessages(id)).toHaveLength(1);
  });

  it('whitespace-only content answers VALIDATION_FAILED for replies and notes', async () => {
    const id = await mine();

    const asReply = await reply(id, ' \t  ');
    const asNote = await note(id, '   ');

    for (const response of [asReply, asNote]) {
      expect(response.status).toBe(400);
      expect(codeOf(response.body)).toBe('VALIDATION_FAILED');
    }
    expect(await chat.storedMessages(id)).toHaveLength(0);
  });

  it('a clientId already used by another author answers VALIDATION_FAILED', async () => {
    const id = await mine();
    await chat.seedMessage(id, { clientId: 'taken', authorType: 'visitor' });

    const response = await reply(id, 'Hi', 'taken');

    expect(response.status).toBe(400);
    expect(codeOf(response.body)).toBe('VALIDATION_FAILED');
  });

  it('RN-12 agent messages never change the AI usage counter', async () => {
    const id = await mine();
    const before = await chat.db
      .select()
      .from(usageCounters)
      .where(eq(usageCounters.organizationId, chat.organizationId));

    await reply(id);
    await note(id);

    const after = await chat.db
      .select()
      .from(usageCounters)
      .where(eq(usageCounters.organizationId, chat.organizationId));
    expect(after).toEqual(before);
  });

  it('SEG-18 message content never reaches the logs', async () => {
    const id = await mine();

    await reply(id, SECRET);
    await note(id, `${SECRET}-note`);
    await reply(uuidv7(), SECRET);

    expect(logs.raw()).not.toContain(SECRET);
  });
});

describe('internal notes', () => {
  it('RN-17 an internal note reaches the conversation room and never the visitor socket, GET /api/widget/conversation or the AI history', async () => {
    const { id, visitorId, token } = await seedFor(assignedTo(agent.membershipId));

    const response = await note(id, 'private-remark-91');

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ message: { isInternalNote: true } });
    expect(chat.spy.conversationEventsOf(id, 'message:new')).toContainEqual(
      expect.objectContaining({ isInternalNote: true, content: 'private-remark-91' }),
    );
    expect(chat.spy.visitorEventsOf(visitorId, 'message:new')).toHaveLength(0);
    const visitorView = await chat.readConversationAs(token);
    expect(JSON.stringify(visitorView.body)).not.toContain('private-remark-91');
    const turns = await listConversationTurns(chat.db, chat.organizationId, id, uuidv7(), 50);
    expect(JSON.stringify(turns)).not.toContain('private-remark-91');
  });

  it('a note on a waiting conversation is stored by any member', async () => {
    const id = await conversationWith({ status: 'waiting' });
    const admin = await addStaff('admin');

    const byAgent = await note(id);
    const byAdmin = await post(admin, id, {
      content: 'fyi',
      isInternalNote: true,
      clientId: 'v1',
    });

    expect(byAgent.status).toBe(201);
    expect(byAdmin.status).toBe(201);
    const stored = await chat.storedMessages(id);
    expect(stored.every((row) => row.isInternalNote && row.authorType === 'agent')).toBe(true);
    expect(stored).toHaveLength(2);
  });

  it('a note on an ai conversation is stored', async () => {
    const id = await conversationWith({ status: 'ai' });

    expect((await note(id)).status).toBe(201);
  });
});

describe('staff authorization', () => {
  it('SEG-01 a message to another organization conversation answers NOT_FOUND', async () => {
    const id = await mine();
    const stranger = await createAccount(chat.app);

    const viaOwnOrg = await post(stranger, id, { content: 'x', clientId: 'x1' });
    const viaForeignOrg = await post(
      stranger,
      id,
      { content: 'x', clientId: 'x2' },
      chat.organizationId,
    );

    expect(viaOwnOrg.status).toBe(404);
    expect(viaForeignOrg.status).toBe(404);
    expect(await chat.storedMessages(id)).toHaveLength(0);
  });

  it('SEG-01 an unknown conversation answers NOT_FOUND', async () => {
    const response = await reply(uuidv7());

    expect(response.status).toBe(404);
    expect(codeOf(response.body)).toBe('NOT_FOUND');
  });

  it('RN-25 replies and notes stay allowed for the demo organization', async () => {
    await chat.db
      .update(organizations)
      .set({ isDemo: true })
      .where(eq(organizations.id, chat.organizationId));
    try {
      const id = await mine();

      const asReply = await reply(id);
      const asNote = await note(id);

      expect(asReply.status).toBe(201);
      expect(asNote.status).toBe(201);
    } finally {
      await chat.db
        .update(organizations)
        .set({ isDemo: false })
        .where(eq(organizations.id, chat.organizationId));
    }
  });

  it('a removed member can no longer post', async () => {
    const leaver = await addStaff();
    const id = await conversationWith(assignedTo(leaver.membershipId));
    await chat.db.delete(memberships).where(eq(memberships.id, leaver.membershipId));

    const response = await post(leaver, id, { content: 'x', clientId: 'l1' });

    expect(response.status).toBe(404);
  });
});

describe('rate limit', () => {
  it('SEG-16 the sixty-first message in a minute answers RATE_LIMITED', async () => {
    const limited = await addStaff();
    const id = await conversationWith({ status: 'waiting' });

    const statuses: number[] = [];
    for (let index = 0; index < 61; index += 1) {
      const response = await post(limited, id, {
        content: 'n',
        isInternalNote: true,
        clientId: `rl-${String(index)}`,
      });
      statuses.push(response.status);
    }

    expect(statuses.slice(0, 60).every((status) => status === 201)).toBe(true);
    expect(statuses[60]).toBe(429);
    const rows = await chat.db.select().from(messages).where(eq(messages.conversationId, id));
    expect(rows).toHaveLength(60);
  });
});
