import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import { memberships, organizations, type Role } from '../../src/database/schema/index.js';
import type { SignupResponse } from '../../src/modules/auth/auth.model.js';
import { sharedDb } from '../fixtures/app.js';
import { buildMembership } from './identity-rows.js';
import { signUp } from './signup.js';

export {
  cookieToken,
  parseSignup,
  postSignup,
  sessionCookie,
  signUp,
  TEST_PASSWORD,
  validSignupBody,
} from './signup.js';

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
