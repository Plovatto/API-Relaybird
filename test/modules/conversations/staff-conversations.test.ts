import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { memberships } from '../../../src/database/schema/index.js';
import { findConversationSummary } from '../../../src/modules/conversations/staff-conversations.repository.js';
import { sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount } from '../../helpers/auth.js';
import {
  at,
  getInbox,
  idsOf,
  insertConversation,
  insertMessage,
  membershipIdOf,
  setupInbox,
  type InboxPage,
  type InboxWorld,
} from '../../helpers/inbox-rows.js';

let world: InboxWorld;

beforeAll(async () => {
  world = await setupInbox();
});

const organizationId = () => world.owner.organizationId;

const freshOrganization = async () => {
  const account = await createAccount(world.app);
  return { ...account, membershipId: await membershipIdOf(account.userId) };
};

const listFor = async (account: { cookie: string; organizationId: string }, tab: string) =>
  (await getInbox(world.app, account.cookie, account.organizationId, `?tab=${tab}`))
    .body as InboxPage;

describe('inbox list', () => {
  it('RF-HUM-01 the queue lists waiting conversations oldest first', async () => {
    const account = await freshOrganization();
    const second = await insertConversation(account.organizationId, {
      status: 'waiting',
      handoffAt: at(20),
      handoffReason: 'visitor_request',
    });
    const first = await insertConversation(account.organizationId, {
      status: 'waiting',
      handoffAt: at(10),
    });
    await insertConversation(account.organizationId, { status: 'ai' });
    await insertConversation(account.organizationId, { status: 'closed', closedAt: at(5) });

    const page = await listFor(account, 'queue');

    expect(idsOf(page)).toEqual([first, second]);
    expect(page.items[1]).toMatchObject({
      status: 'waiting',
      handoffReason: 'visitor_request',
      assignee: null,
    });
  });

  it('mine lists only the conversations assigned to the caller', async () => {
    const account = await freshOrganization();
    const colleague = await createAccount(world.app, account.organizationId, 'agent');
    const colleagueMembershipId = await membershipIdOf(colleague.userId);
    const mine = await insertConversation(account.organizationId, {
      status: 'assigned',
      assignedTo: account.membershipId,
      assignedAt: at(1),
      lastMessageAt: at(30),
    });
    const newer = await insertConversation(account.organizationId, {
      status: 'assigned',
      assignedTo: account.membershipId,
      assignedAt: at(2),
      lastMessageAt: at(40),
    });
    await insertConversation(account.organizationId, {
      status: 'assigned',
      assignedTo: colleagueMembershipId,
    });
    await insertConversation(account.organizationId, { status: 'waiting', handoffAt: at(3) });

    const page = await listFor(account, 'mine');

    expect(idsOf(page)).toEqual([newer, mine]);
  });

  it('all excludes closed conversations and sorts by recent activity', async () => {
    const account = await freshOrganization();
    const older = await insertConversation(account.organizationId, {
      status: 'ai',
      lastMessageAt: at(10),
    });
    const newer = await insertConversation(account.organizationId, {
      status: 'waiting',
      handoffAt: at(5),
      lastMessageAt: at(50),
    });
    await insertConversation(account.organizationId, {
      status: 'closed',
      closedAt: at(60),
      lastMessageAt: at(60),
    });

    const page = await listFor(account, 'all');

    expect(idsOf(page)).toEqual([newer, older]);
  });

  it('closed is ordered by the closing time', async () => {
    const account = await freshOrganization();
    const closedFirst = await insertConversation(account.organizationId, {
      status: 'closed',
      closedAt: at(10),
      closedBy: 'agent',
      lastMessageAt: at(90),
    });
    const closedLast = await insertConversation(account.organizationId, {
      status: 'closed',
      closedAt: at(20),
      closedBy: 'visitor',
      lastMessageAt: at(15),
    });
    await insertConversation(account.organizationId, { status: 'ai' });

    const page = await listFor(account, 'closed');

    expect(idsOf(page)).toEqual([closedLast, closedFirst]);
    expect(page.items[0]).toMatchObject({ closedBy: 'visitor', status: 'closed' });
  });

  it('the cursor pages without duplicates or gaps under equal timestamps', async () => {
    const account = await freshOrganization();
    const created: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      created.push(
        await insertConversation(account.organizationId, {
          status: 'waiting',
          handoffAt: at(10),
        }),
      );
    }
    const seen: string[] = [];
    let cursor: string | null = null;

    do {
      const query: string = `?tab=queue&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const response = await getInbox(world.app, account.cookie, account.organizationId, query);
      const page = response.body as InboxPage;
      seen.push(...idsOf(page));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toHaveLength(5);
    expect(new Set(seen)).toEqual(new Set(created));
  });

  it('a limit above 100 answers VALIDATION_FAILED', async () => {
    const response = await getInbox(
      world.app,
      world.owner.cookie,
      organizationId(),
      '?tab=all&limit=101',
    );

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('an unknown tab or a malformed cursor answers VALIDATION_FAILED', async () => {
    const badTab = await getInbox(world.app, world.owner.cookie, organizationId(), '?tab=other');
    const badCursor = await getInbox(
      world.app,
      world.owner.cookie,
      organizationId(),
      '?tab=all&cursor=nope',
    );

    expect(badTab.status).toBe(400);
    expect(badCursor.status).toBe(400);
  });
});

describe('inbox counters', () => {
  it('RF-HUM-01 counts match the four tabs', async () => {
    const account = await freshOrganization();
    await insertConversation(account.organizationId, { status: 'waiting', handoffAt: at(1) });
    await insertConversation(account.organizationId, { status: 'waiting', handoffAt: at(2) });
    await insertConversation(account.organizationId, { status: 'ai' });
    await insertConversation(account.organizationId, {
      status: 'assigned',
      assignedTo: account.membershipId,
    });
    await insertConversation(account.organizationId, { status: 'closed', closedAt: at(3) });

    const response = await request(world.app)
      .get(`/api/orgs/${account.organizationId}/conversations/counts`)
      .set('Origin', webOrigin)
      .set('Cookie', account.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ queue: 2, mine: 1, all: 4, closed: 1 });
    for (const tab of ['queue', 'mine', 'all', 'closed'] as const) {
      const page = await listFor(account, tab);
      expect((response.body as Record<string, number>)[tab]).toBe(page.items.length);
    }
  });

  it('counts are zero for an empty organization', async () => {
    const account = await freshOrganization();

    const response = await request(world.app)
      .get(`/api/orgs/${account.organizationId}/conversations/counts`)
      .set('Origin', webOrigin)
      .set('Cookie', account.cookie);

    expect(response.body).toEqual({ queue: 0, mine: 0, all: 0, closed: 0 });
  });
});

describe('conversation summary', () => {
  it('RF-HUM-01 the preview skips internal notes and system messages and is cut at 140 characters', async () => {
    const account = await freshOrganization();
    const id = await insertConversation(account.organizationId, { status: 'ai' });
    const longText = `${'word '.repeat(60)}\n\nend`;
    await insertMessage(account.organizationId, id, {
      authorType: 'ai',
      content: longText,
      createdAt: at(10),
    });
    await insertMessage(account.organizationId, id, {
      authorType: 'agent',
      content: 'private note',
      isInternalNote: true,
      createdAt: at(20),
    });
    await insertMessage(account.organizationId, id, {
      authorType: 'system',
      content: 'handoff.queued',
      createdAt: at(30),
    });
    await insertMessage(account.organizationId, id, {
      authorType: 'agent',
      content: 'typing',
      status: 'streaming',
      createdAt: at(40),
    });

    const [summary] = (await listFor(account, 'all')).items;

    expect(summary?.lastMessage).toMatchObject({
      authorType: 'ai',
      createdAt: at(10).toISOString(),
    });
    expect(summary?.lastMessage?.preview).toHaveLength(140);
    expect(summary?.lastMessage?.preview).not.toMatch(/\s{2}/u);
    expect(summary?.lastMessage?.preview.startsWith('word word word')).toBe(true);
  });

  it('a conversation without a previewable message has no last message', async () => {
    const account = await freshOrganization();
    const id = await insertConversation(account.organizationId, { status: 'ai' });
    await insertMessage(account.organizationId, id, {
      authorType: 'system',
      content: 'handoff.queued',
    });

    const [summary] = (await listFor(account, 'all')).items;

    expect(summary?.lastMessage).toBeNull();
  });

  it('hasContact follows the visitor email', async () => {
    const account = await freshOrganization();
    const withEmail = await insertConversation(
      account.organizationId,
      { status: 'ai', lastMessageAt: at(20) },
      { email: 'ana@example.com', consentAt: at(1), name: 'Ana' },
    );
    const withoutEmail = await insertConversation(account.organizationId, {
      status: 'ai',
      lastMessageAt: at(10),
    });

    const page = await listFor(account, 'all');

    expect(idsOf(page)).toEqual([withEmail, withoutEmail]);
    expect(page.items[0]?.visitor).toMatchObject({ name: 'Ana', hasContact: true });
    expect(page.items[1]?.visitor).toMatchObject({ name: null, hasContact: false });
    expect(JSON.stringify(page)).not.toContain('ana@example.com');
  });

  it('the assignee shows the effective display name', async () => {
    const account = await freshOrganization();
    const id = await insertConversation(account.organizationId, {
      status: 'assigned',
      assignedTo: account.membershipId,
      assignedAt: at(1),
    });

    const beforeName = (await listFor(account, 'mine')).items[0];
    await sharedDb()
      .update(memberships)
      .set({ displayName: 'Ana from support' })
      .where(eq(memberships.id, account.membershipId));
    const afterName = (await listFor(account, 'mine')).items[0];

    expect(beforeName?.assignee).toEqual({
      membershipId: account.membershipId,
      displayName: 'Ana Souza',
    });
    expect(afterName?.assignee).toEqual({
      membershipId: account.membershipId,
      displayName: 'Ana from support',
    });
    expect(afterName?.id).toBe(id);
  });

  it('findConversationSummary returns one summary of the organization only', async () => {
    const account = await freshOrganization();
    const other = await freshOrganization();
    const id = await insertConversation(account.organizationId, { status: 'ai' });

    const found = await findConversationSummary(sharedDb(), account.organizationId, id);
    const foreign = await findConversationSummary(sharedDb(), other.organizationId, id);

    expect(found).toMatchObject({ id, status: 'ai' });
    expect(foreign).toBeUndefined();
  });
});

describe('inbox access', () => {
  it('SEG-02 every role reads the inbox', async () => {
    const account = await freshOrganization();
    await insertConversation(account.organizationId, { status: 'ai' });
    const admin = await createAccount(world.app, account.organizationId, 'admin');
    const agent = await createAccount(world.app, account.organizationId, 'agent');

    for (const member of [account, admin, agent]) {
      const page = await listFor(member, 'all');
      const counts = await request(world.app)
        .get(`/api/orgs/${account.organizationId}/conversations/counts`)
        .set('Origin', webOrigin)
        .set('Cookie', member.cookie);

      expect(page.items).toHaveLength(1);
      expect(counts.status).toBe(200);
    }
  });

  it('RN-01 another organization conversations never appear', async () => {
    const account = await freshOrganization();
    const other = await freshOrganization();
    await insertConversation(other.organizationId, { status: 'waiting', handoffAt: at(1) });

    const page = await listFor(account, 'queue');

    expect(page.items).toEqual([]);
  });

  it('requires a session', async () => {
    const response = await request(world.app)
      .get(`/api/orgs/${organizationId()}/conversations`)
      .set('Origin', webOrigin);

    expect(response.status).toBe(401);
  });
});
