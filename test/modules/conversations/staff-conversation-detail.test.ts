import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  citations,
  conversations,
  documents,
  memberships,
  messages,
  organizations,
  visitors,
  type NewMessage,
  type Role,
} from '../../../src/database/schema/index.js';
import { maskVisitorEmail } from '../../../src/modules/conversations/visitor-email-mask.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { buildDocument } from '../../helpers/knowledge-rows.js';
import { only } from '../../helpers/rows.js';
import {
  buildCitation,
  buildConversation,
  buildMessage,
  buildVisitor,
} from '../../helpers/widget-rows.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface DetailBody {
  conversation: {
    id: string;
    locale: string;
    pageUrl: string | null;
    visitorSeenAt: string | null;
    visitor: { email: string | null; name: string | null; hasContact: boolean };
    lastMessage: { authorType: string; preview: string } | null;
    assignee: { membershipId: string; displayName: string } | null;
  };
  messages: {
    id: string;
    authorType: string;
    isInternalNote: boolean;
    status: string;
    content: string;
    author: { membershipId: string; displayName: string } | null;
    citations: { ordinal: number; documentId: string | null; score: number }[];
  }[];
  olderCursor: string | null;
}

interface OlderBody {
  messages: DetailBody['messages'];
  olderCursor: string | null;
}

let app: TestApp;

const at = (minute: number) => new Date(Date.UTC(2026, 5, 1, 12, minute, 0));

const detailUrl = (orgId: string, id: string, suffix = '') =>
  `/api/orgs/${orgId}/conversations/${id}${suffix}`;

const getDetail = (account: TestAccount, id: string, orgId = account.organizationId) =>
  request(app).get(detailUrl(orgId, id)).set('Cookie', account.cookie);

const getOlder = (account: TestAccount, id: string, query = '') =>
  request(app)
    .get(`${detailUrl(account.organizationId, id, '/messages')}${query}`)
    .set('Cookie', account.cookie);

const seedConversation = async (
  organizationId: string,
  visitorOverrides: Parameters<typeof buildVisitor>[1] = {},
) => {
  const visitor = buildVisitor(organizationId, visitorOverrides);
  await sharedDb().insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id, {
    locale: 'pt',
    pageUrl: 'https://shop.example.com/delivery',
    visitorSeenAt: at(30),
  });
  await sharedDb().insert(conversations).values(conversation);
  return { visitor, conversation };
};

const seedMessage = async (
  organizationId: string,
  conversationId: string,
  minute: number,
  overrides: Partial<NewMessage> = {},
) => {
  const row = buildMessage(organizationId, conversationId, {
    createdAt: at(minute),
    ...overrides,
  });
  await sharedDb().insert(messages).values(row);
  return row;
};

const membershipIdOf = async (account: TestAccount): Promise<string> =>
  only(
    await sharedDb()
      .select({ id: memberships.id })
      .from(memberships)
      .where(eq(memberships.userId, account.userId)),
  ).id;

beforeAll(() => {
  app = buildTestApp();
});

describe('maskVisitorEmail', () => {
  it('SEG-20 keeps the first letter, the first letter of the domain and the TLD', () => {
    expect(maskVisitorEmail('ana.silva@gmail.com')).toBe('a•••@g•••.com');
  });

  it('SEG-20 hides everything when the address has no domain', () => {
    expect(maskVisitorEmail('broken')).toBe('•••');
  });
});

describe('GET /api/orgs/:orgId/conversations/:id', () => {
  it('RF-HUM-04 the detail returns the full history with AI citations, the page URL and the visitor language', async () => {
    const account = await createAccount(app);
    const { visitor, conversation } = await seedConversation(account.organizationId, {
      name: 'Bia',
      email: 'bia@example.com',
      consentAt: at(1),
    });
    const document = buildDocument(account.organizationId);
    await sharedDb().insert(documents).values(document);
    await seedMessage(account.organizationId, conversation.id, 1);
    const answer = await seedMessage(account.organizationId, conversation.id, 2, {
      authorType: 'ai',
      content: 'Delivery takes three business days.',
      outcome: 'answered',
    });
    await sharedDb()
      .insert(citations)
      .values(buildCitation(account.organizationId, answer.id, { documentId: document.id }));

    const response = await getDetail(account, conversation.id);

    expect(response.status).toBe(200);
    const body = response.body as DetailBody;
    expect(body.conversation).toMatchObject({
      id: conversation.id,
      locale: 'pt',
      pageUrl: 'https://shop.example.com/delivery',
      visitorSeenAt: at(30).toISOString(),
      visitor: { id: visitor.id, name: 'Bia', email: 'bia@example.com', hasContact: true },
      lastMessage: { authorType: 'ai', preview: 'Delivery takes three business days.' },
    });
    expect(body.messages.map(({ authorType }) => authorType)).toEqual(['visitor', 'ai']);
    expect(body.messages[1]?.citations).toMatchObject([
      { ordinal: 1, documentId: document.id, score: 0.82 },
    ]);
    expect(body.olderCursor).toBeNull();
  });

  it('RF-HUM-05 internal notes are part of the staff history but never the preview', async () => {
    const account = await createAccount(app);
    const { conversation } = await seedConversation(account.organizationId);
    await seedMessage(account.organizationId, conversation.id, 1);
    await seedMessage(account.organizationId, conversation.id, 2, {
      authorType: 'agent',
      content: 'Customer is a VIP',
      isInternalNote: true,
    });

    const body = (await getDetail(account, conversation.id)).body as DetailBody;

    expect(body.messages.map(({ isInternalNote }) => isInternalNote)).toEqual([false, true]);
    expect(body.conversation.lastMessage).toMatchObject({
      authorType: 'visitor',
      preview: 'How long is delivery?',
    });
  });

  it('streaming rows are excluded', async () => {
    const account = await createAccount(app);
    const { conversation } = await seedConversation(account.organizationId);
    await seedMessage(account.organizationId, conversation.id, 1);
    await seedMessage(account.organizationId, conversation.id, 2, {
      authorType: 'ai',
      content: '',
      status: 'streaming',
    });

    const body = (await getDetail(account, conversation.id)).body as DetailBody;

    expect(body.messages).toHaveLength(1);
  });

  it('a deleted member message has author null and a live member shows the effective name', async () => {
    const owner = await createAccount(app);
    const agent = await createAccount(app, owner.organizationId, 'agent');
    const agentMembershipId = await membershipIdOf(agent);
    await sharedDb()
      .update(memberships)
      .set({ displayName: 'Dani Support' })
      .where(eq(memberships.id, agentMembershipId));
    const { conversation } = await seedConversation(owner.organizationId);
    await seedMessage(owner.organizationId, conversation.id, 1, {
      authorType: 'agent',
      authorMembershipId: agentMembershipId,
      content: 'Hello from Dani',
    });
    await seedMessage(owner.organizationId, conversation.id, 2, {
      authorType: 'agent',
      authorMembershipId: null,
      content: 'Hello from a former member',
    });

    const body = (await getDetail(owner, conversation.id)).body as DetailBody;

    expect(body.messages.map(({ author }) => author)).toEqual([
      { membershipId: agentMembershipId, displayName: 'Dani Support' },
      null,
    ]);
  });

  it('RF-HUM-04 the detail carries no IP or location field', async () => {
    const account = await createAccount(app);
    const { conversation } = await seedConversation(account.organizationId, {
      lastOrigin: 'https://shop.example.com',
    });
    await seedMessage(account.organizationId, conversation.id, 1);

    const serialized = JSON.stringify((await getDetail(account, conversation.id)).body);

    expect(serialized).not.toMatch(/"(ip|userAgent|origin|lastOrigin|location|tokenHash)"/u);
    expect(serialized).not.toContain('shop.example.com"');
  });

  it('SEG-20 the visitor email is masked in a demo organization', async () => {
    const account = await createAccount(app);
    await sharedDb()
      .update(organizations)
      .set({ isDemo: true })
      .where(eq(organizations.id, account.organizationId));
    const { conversation } = await seedConversation(account.organizationId, {
      email: 'bia@example.com',
      consentAt: at(1),
    });

    const body = (await getDetail(account, conversation.id)).body as DetailBody;

    expect(body.conversation.visitor).toMatchObject({
      email: 'b•••@e•••.com',
      hasContact: true,
    });
  });

  it('SEG-02 every role reads a conversation', async () => {
    const owner = await createAccount(app);
    const { conversation } = await seedConversation(owner.organizationId);
    const roles: Role[] = ['admin', 'agent'];

    for (const role of roles) {
      const member = await createAccount(app, owner.organizationId, role);
      expect((await getDetail(member, conversation.id)).status, role).toBe(200);
    }
    expect((await getDetail(owner, conversation.id)).status).toBe(200);
  });

  it('RN-01 another organization conversation and a malformed id answer NOT_FOUND', async () => {
    const account = await createAccount(app);
    const other = await createAccount(app);
    const { conversation } = await seedConversation(other.organizationId);

    const foreign = await getDetail(account, conversation.id);
    const malformed = await getDetail(account, 'not-a-uuid');

    expect(foreign.status).toBe(404);
    expect(foreign.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(malformed.status).toBe(404);
  });
});

describe('GET /api/orgs/:orgId/conversations/:id/messages', () => {
  it('older pages join the detail without overlap', async () => {
    const account = await createAccount(app);
    const { conversation } = await seedConversation(account.organizationId);
    for (let minute = 1; minute <= 105; minute += 1) {
      await seedMessage(account.organizationId, conversation.id, minute, {
        content: `message ${String(minute)}`,
      });
    }

    const first = (await getDetail(account, conversation.id)).body as DetailBody;
    const second = await getOlder(account, conversation.id, `?cursor=${first.olderCursor ?? ''}`);
    const older = second.body as OlderBody;

    expect(first.messages).toHaveLength(100);
    expect(first.messages[0]?.content).toBe('message 6');
    expect(first.olderCursor).not.toBeNull();
    expect(older.messages.map(({ content }) => content)).toEqual([
      'message 1',
      'message 2',
      'message 3',
      'message 4',
      'message 5',
    ]);
    expect(older.olderCursor).toBeNull();
  });

  it('limit above 100 or an invalid cursor answers VALIDATION_FAILED', async () => {
    const account = await createAccount(app);
    const { conversation } = await seedConversation(account.organizationId);

    const tooMany = await getOlder(account, conversation.id, '?limit=101');
    const badCursor = await getOlder(account, conversation.id, '?cursor=nope');

    expect(tooMany.status).toBe(400);
    expect(tooMany.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(badCursor.status).toBe(400);
  });

  it('RN-01 another organization conversation answers NOT_FOUND', async () => {
    const account = await createAccount(app);
    const other = await createAccount(app);
    const { conversation } = await seedConversation(other.organizationId);

    const response = await getOlder(account, conversation.id);

    expect(response.status).toBe(404);
  });
});
