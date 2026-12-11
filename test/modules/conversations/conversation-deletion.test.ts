import { and, eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  auditEvents,
  citations,
  conversations,
  messages,
  unansweredQuestions,
  visitors,
  type ConversationStatus,
  type Role,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { insertConversation, insertMessage } from '../../helpers/inbox-rows.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import {
  buildCitation,
  buildConversation,
  buildUnansweredQuestion,
} from '../../helpers/widget-rows.js';

const spy = createRealtimeSpy();

let app: Express;
let owner: TestAccount;

beforeAll(async () => {
  app = buildTestApp({ realtime: spy.realtime });
  owner = await createAccount(app);
});

const remove = (member: TestAccount, conversationId: string) =>
  request(app)
    .delete(`/api/orgs/${member.organizationId}/conversations/${conversationId}`)
    .set('Origin', webOrigin)
    .set('Cookie', member.cookie);

const closed = (status: ConversationStatus = 'closed') =>
  insertConversation(owner.organizationId, { status });

const conversationRows = (conversationId: string) =>
  sharedDb().select().from(conversations).where(eq(conversations.id, conversationId));

const visitorOf = async (conversationId: string): Promise<string> =>
  only(await conversationRows(conversationId)).visitorId;

const visitorRows = (visitorId: string) =>
  sharedDb().select().from(visitors).where(eq(visitors.id, visitorId));

const codeOf = (body: unknown): string => (body as { code: string }).code;

describe('conversation deletion', () => {
  it('PRIV-04 an owner deletes a closed conversation with its messages, citations and unanswered questions', async () => {
    const id = await closed();
    const messageId = await insertMessage(owner.organizationId, id);
    await sharedDb().insert(citations).values(buildCitation(owner.organizationId, messageId));
    await sharedDb()
      .insert(unansweredQuestions)
      .values(buildUnansweredQuestion(owner.organizationId, messageId));

    const response = await remove(owner, id);

    expect(response.status).toBe(204);
    expect(await conversationRows(id)).toEqual([]);
    expect(await sharedDb().select().from(messages).where(eq(messages.conversationId, id))).toEqual(
      [],
    );
    expect(
      await sharedDb().select().from(citations).where(eq(citations.messageId, messageId)),
    ).toEqual([]);
    expect(
      await sharedDb()
        .select()
        .from(unansweredQuestions)
        .where(eq(unansweredQuestions.messageId, messageId)),
    ).toEqual([]);
  });

  it('PRIV-04 an admin can delete as well', async () => {
    const admin = await createAccount(app, owner.organizationId, 'admin');
    const id = await closed();

    expect((await remove(admin, id)).status).toBe(204);
    expect(await conversationRows(id)).toEqual([]);
  });

  it('SEG-02 agents get FORBIDDEN and the conversation stays', async () => {
    const agent = await createAccount(app, owner.organizationId, 'agent' satisfies Role);
    const id = await closed();

    const response = await remove(agent, id);

    expect(response.status).toBe(403);
    expect(codeOf(response.body)).toBe('FORBIDDEN');
    expect(await conversationRows(id)).toHaveLength(1);
  });

  it.each(['ai', 'waiting', 'assigned'] as const)(
    'an %s conversation answers CONVERSATION_NOT_CLOSED and stays',
    async (status) => {
      const id = await closed(status);

      const response = await remove(owner, id);

      expect(response.status).toBe(409);
      expect(codeOf(response.body)).toBe('CONVERSATION_NOT_CLOSED');
      expect(await conversationRows(id)).toHaveLength(1);
    },
  );

  it('the visitor is deleted when it was its only conversation', async () => {
    const id = await closed();
    const visitorId = await visitorOf(id);

    await remove(owner, id);

    expect(await visitorRows(visitorId)).toEqual([]);
  });

  it('the visitor is kept when it has another conversation', async () => {
    const id = await closed();
    const visitorId = await visitorOf(id);
    await sharedDb()
      .insert(conversations)
      .values(buildConversation(owner.organizationId, visitorId, { status: 'ai' }));

    await remove(owner, id);

    expect(await visitorRows(visitorId)).toHaveLength(1);
  });

  it('a second delete answers NOT_FOUND', async () => {
    const id = await closed();
    await remove(owner, id);

    const response = await remove(owner, id);

    expect(response.status).toBe(404);
    expect(codeOf(response.body)).toBe('NOT_FOUND');
  });

  it('a malformed id answers NOT_FOUND', async () => {
    const response = await remove(owner, 'not-a-uuid');

    expect(response.status).toBe(404);
  });

  it('RF-ORG-11 the audit event carries the message count and no content', async () => {
    const id = await closed();
    await insertMessage(owner.organizationId, id, { content: 'secret visitor text' });
    await insertMessage(owner.organizationId, id, { content: 'another secret' });

    await remove(owner, id);

    const events = await sharedDb()
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.organizationId, owner.organizationId), eq(auditEvents.targetId, id)),
      );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'conversation.deleted',
      actorUserId: owner.userId,
      targetType: 'conversation',
      metadata: { messageCount: 2, visitorDeleted: true },
    });
    expect(JSON.stringify(events[0])).not.toContain('secret');
  });

  it('the staff room gets conversation:deleted after the commit and the visitor gets nothing', async () => {
    const id = await closed();
    const visitorId = await visitorOf(id);
    const before = spy.visitorEvents.length;

    await remove(owner, id);

    expect(
      spy
        .publishedTo(owner.organizationId)
        .filter(({ event }) => event === 'conversation:deleted')
        .map(({ payload }) => payload),
    ).toContainEqual({ conversationId: id });
    expect(spy.visitorEvents.length).toBe(before);
    expect(spy.visitorEventsOf(visitorId)).toEqual([]);
  });

  it('no event is published when the conversation is not closed', async () => {
    const id = await closed('waiting');

    await remove(owner, id);

    expect(
      spy
        .publishedTo(owner.organizationId)
        .filter(
          ({ event, payload }) =>
            event === 'conversation:deleted' && JSON.stringify(payload).includes(id),
        ),
    ).toEqual([]);
  });
});
