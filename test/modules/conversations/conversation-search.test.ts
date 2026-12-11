import { beforeAll, describe, expect, it } from 'vitest';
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

interface Searcher {
  cookie: string;
  organizationId: string;
  membershipId: string;
}

const freshSearcher = async (): Promise<Searcher> => {
  const account = await createAccount(world.app);
  return { ...account, membershipId: await membershipIdOf(account.userId) };
};

const search = async (account: Searcher, term: string, tab = 'all'): Promise<InboxPage> => {
  const response = await getInbox(
    world.app,
    account.cookie,
    account.organizationId,
    `?tab=${tab}&q=${encodeURIComponent(term)}`,
  );
  expect(response.status).toBe(200);
  return response.body as InboxPage;
};

const conversationWith = async (
  account: Searcher,
  content: string,
  overrides: Parameters<typeof insertMessage>[2] = {},
  status: 'ai' | 'waiting' | 'closed' = 'ai',
): Promise<string> => {
  const id = await insertConversation(account.organizationId, {
    status,
    ...(status === 'waiting' ? { handoffAt: at(1) } : {}),
    ...(status === 'closed' ? { closedAt: at(1) } : {}),
  });
  await insertMessage(account.organizationId, id, { content, ...overrides });
  return id;
};

describe('conversation search', () => {
  it('RF-HUM-10 search matches message text case-insensitively', async () => {
    const account = await freshSearcher();
    const match = await conversationWith(account, 'Where is my REFUND?');
    await conversationWith(account, 'How long is delivery?');

    const page = await search(account, 'refund');

    expect(idsOf(page)).toEqual([match]);
  });

  it('matches the visitor name and email', async () => {
    const account = await freshSearcher();
    const byName = await insertConversation(
      account.organizationId,
      { status: 'ai', lastMessageAt: at(20) },
      { name: 'Carolina Prado' },
    );
    const byEmail = await insertConversation(
      account.organizationId,
      { status: 'ai', lastMessageAt: at(10) },
      { email: 'buyer@shop.example', consentAt: at(1) },
    );
    await insertConversation(account.organizationId, { status: 'ai' });

    expect(idsOf(await search(account, 'carolina'))).toEqual([byName]);
    expect(idsOf(await search(account, 'SHOP.example'))).toEqual([byEmail]);
  });

  it('matches an internal note', async () => {
    const account = await freshSearcher();
    const id = await conversationWith(account, 'Hello');
    await insertMessage(account.organizationId, id, {
      authorType: 'agent',
      content: 'Customer is a wholesale buyer',
      isInternalNote: true,
    });

    expect(idsOf(await search(account, 'wholesale'))).toEqual([id]);
  });

  it('ignores system messages and streaming drafts', async () => {
    const account = await freshSearcher();
    const id = await conversationWith(account, 'Hello');
    await insertMessage(account.organizationId, id, {
      authorType: 'system',
      content: 'handoff.queued',
    });
    await insertMessage(account.organizationId, id, {
      authorType: 'ai',
      content: 'half written answer',
      status: 'streaming',
    });

    expect(idsOf(await search(account, 'handoff'))).toEqual([]);
    expect(idsOf(await search(account, 'half written'))).toEqual([]);
  });

  it('matches percent, underscore and backslash literally', async () => {
    const account = await freshSearcher();
    const percent = await conversationWith(account, 'Is the 100% cotton option available?');
    const underscore = await conversationWith(account, 'My order is order_id_42');
    const backslash = await conversationWith(account, 'The path is C:\\temp\\file');
    await conversationWith(account, 'I want 1000 items in orderXidX42 form on a Ctemp');

    expect(idsOf(await search(account, '0% c'))).toEqual([percent]);
    expect(idsOf(await search(account, 'order_id_'))).toEqual([underscore]);
    expect(idsOf(await search(account, 'C:\\temp'))).toEqual([backslash]);
    expect(idsOf(await search(account, '%%'))).toEqual([]);
  });

  it('one character answers VALIDATION_FAILED', async () => {
    const account = await freshSearcher();

    const response = await getInbox(world.app, account.cookie, account.organizationId, '?q=a');
    const blank = await getInbox(world.app, account.cookie, account.organizationId, '?q=%20%20');
    const long = await getInbox(
      world.app,
      account.cookie,
      account.organizationId,
      `?q=${'a'.repeat(101)}`,
    );

    for (const failed of [response, blank, long]) {
      expect(failed.status).toBe(400);
      expect(failed.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });

  it('search respects the tab', async () => {
    const account = await freshSearcher();
    const waiting = await conversationWith(account, 'Invoice question', {}, 'waiting');
    const closed = await conversationWith(account, 'Invoice closed', {}, 'closed');
    const ai = await conversationWith(account, 'Invoice with the assistant');

    expect(idsOf(await search(account, 'invoice', 'queue'))).toEqual([waiting]);
    expect(idsOf(await search(account, 'invoice', 'closed'))).toEqual([closed]);
    expect(new Set(idsOf(await search(account, 'invoice', 'all')))).toEqual(new Set([waiting, ai]));
    expect(idsOf(await search(account, 'invoice', 'mine'))).toEqual([]);
  });

  it('a conversation with several matching messages is listed once', async () => {
    const account = await freshSearcher();
    const id = await conversationWith(account, 'shipping question');
    await insertMessage(account.organizationId, id, {
      authorType: 'ai',
      content: 'shipping takes three days',
    });

    expect(idsOf(await search(account, 'shipping'))).toEqual([id]);
  });

  it('accented and unaccented spellings are distinct', async () => {
    const account = await freshSearcher();
    const accented = await conversationWith(account, 'Preciso de ajuda com o cartão');
    const plain = await conversationWith(account, 'Preciso de ajuda com o cartao');

    expect(idsOf(await search(account, 'cartão'))).toEqual([accented]);
    expect(idsOf(await search(account, 'cartao'))).toEqual([plain]);
  });

  it('RN-01 search never matches another organization messages', async () => {
    const account = await freshSearcher();
    const other = await freshSearcher();
    await conversationWith(other, 'secret roadmap question');
    await insertConversation(other.organizationId, { status: 'ai' }, { name: 'Roadmap Visitor' });

    expect(idsOf(await search(account, 'roadmap'))).toEqual([]);
    expect(idsOf(await search(other, 'roadmap'))).toHaveLength(2);
  });
});
