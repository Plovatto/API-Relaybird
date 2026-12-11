import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import {
  conversations,
  memberships,
  messages,
  visitors,
  type NewConversation,
  type NewMessage,
  type NewVisitor,
} from '../../src/database/schema/index.js';
import type { ConversationSummary } from '../../src/modules/conversations/staff-conversation.mapper.js';
import { buildTestApp, sharedDb, webOrigin } from '../fixtures/app.js';
import { createAccount, type TestAccount } from './auth.js';
import { only } from './rows.js';
import { buildConversation, buildMessage, buildVisitor } from './widget-rows.js';

const BASE_TIME = new Date('2026-06-01T10:00:00.000Z');

export const at = (seconds: number): Date => new Date(BASE_TIME.getTime() + seconds * 1000);

export interface InboxPage {
  items: ConversationSummary[];
  nextCursor: string | null;
}

export interface InboxWorld {
  app: Express;
  owner: TestAccount;
  membershipId: string;
}

export const membershipIdOf = async (userId: string): Promise<string> =>
  only(await sharedDb().select().from(memberships).where(eq(memberships.userId, userId))).id;

export const setupInbox = async (): Promise<InboxWorld> => {
  const app = buildTestApp();
  const owner = await createAccount(app);
  return { app, owner, membershipId: await membershipIdOf(owner.userId) };
};

export const insertConversation = async (
  organizationId: string,
  overrides: Partial<NewConversation> = {},
  visitorOverrides: Partial<NewVisitor> = {},
): Promise<string> => {
  const visitor = buildVisitor(organizationId, visitorOverrides);
  await sharedDb().insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id, overrides);
  await sharedDb().insert(conversations).values(conversation);
  return conversation.id;
};

export const insertMessage = async (
  organizationId: string,
  conversationId: string,
  overrides: Partial<NewMessage> = {},
): Promise<string> => {
  const message = buildMessage(organizationId, conversationId, overrides);
  await sharedDb().insert(messages).values(message);
  return message.id;
};

export const getInbox = (app: Express, cookie: string, organizationId: string, query = '') =>
  request(app)
    .get(`/api/orgs/${organizationId}/conversations${query}`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie);

export const idsOf = (page: InboxPage): string[] => page.items.map(({ id }) => id);
