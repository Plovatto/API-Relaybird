import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { memberships, organizations, type Role } from '../../src/database/schema/index.js';
import { SignupResponseSchema, type SignupResponse } from '../../src/modules/auth/auth.model.js';
import { sharedDb, webOrigin } from '../fixtures/app.js';
import { buildMembership } from './identity-rows.js';

export const TEST_PASSWORD = 'S3cure-Passphrase-42';

export const validSignupBody = (overrides: Record<string, unknown> = {}) => ({
  name: 'Ana Souza',
  email: `user-${uuidv7()}@example.com`,
  password: TEST_PASSWORD,
  organizationName: `Acme ${uuidv7()}`,
  ...overrides,
});

export const postSignup = (app: Express, body: object, headers: Record<string, string> = {}) =>
  request(app).post('/api/auth/signup').set('Origin', webOrigin).set(headers).send(body);

export const sessionCookie = (response: request.Response): string => {
  const header: unknown = response.headers['set-cookie'];
  const cookies = Array.isArray(header) ? header : [];
  const cookie = cookies.find(
    (entry): entry is string => typeof entry === 'string' && entry.startsWith('rb_session='),
  );
  if (cookie === undefined) {
    throw new Error('the response did not set the rb_session cookie');
  }
  return cookie;
};

export const cookieToken = (cookie: string): string => {
  const [pair = ''] = cookie.split(';');
  return pair.slice('rb_session='.length);
};

export const parseSignup = (response: request.Response): SignupResponse =>
  SignupResponseSchema.parse(response.body);

export const signUp = async (app: Express, overrides: Record<string, unknown> = {}) => {
  const body = validSignupBody(overrides);
  const response = await postSignup(app, body);
  const [pair = ''] = sessionCookie(response).split(';');
  return { response, body: parseSignup(response), cookie: pair, token: cookieToken(pair) };
};

export interface TestAccount {
  cookie: string;
  organizationId: string;
  userId: string;
}

export const createAccount = async (
  app: Express,
  organizationId?: string,
  role?: Role,
): Promise<TestAccount> => {
  const created = await signUp(app);
  if (organizationId !== undefined && role !== undefined) {
    await sharedDb()
      .insert(memberships)
      .values(buildMembership(organizationId, created.body.user.id, role));
  }
  return {
    cookie: created.cookie,
    organizationId: organizationId ?? created.body.organization.id,
    userId: created.body.user.id,
  };
};

export const releaseOwnedOrganization = async (account: { body: SignupResponse }) => {
  await sharedDb()
    .update(organizations)
    .set({ deletedAt: new Date() })
    .where(eq(organizations.id, account.body.organization.id));
};
