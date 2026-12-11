import { randomBytes } from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';
import { DEMO_ACCOUNT_EMAIL } from '../../config/demo.js';
import type { Database } from '../../database/client.js';
import type { PasswordHasher } from '../../lib/password.js';
import { findActiveUserByEmail, insertUser } from '../auth/auth.repository.js';
import {
  findMembershipOfUser,
  insertAgentMembership,
  updateMembershipDisplayName,
} from './demo-account.repository.js';

const DEMO_AGENT_DISPLAY_NAME = 'Alex';
const DEMO_ACCOUNT_NAME = 'Alex Rivera';
const PASSWORD_BYTES = 32;

interface DemoAccount {
  userId: string;
  membershipId: string;
}

export const ensureDemoAccount = async (
  db: Database,
  { organizationId, passwordHasher }: { organizationId: string; passwordHasher: PasswordHasher },
): Promise<DemoAccount> => {
  const user =
    (await findActiveUserByEmail(db, DEMO_ACCOUNT_EMAIL)) ??
    (await insertUser(db, {
      id: uuidv7(),
      email: DEMO_ACCOUNT_EMAIL,
      name: DEMO_ACCOUNT_NAME,
      passwordHash: await passwordHasher.hash(randomBytes(PASSWORD_BYTES).toString('base64url')),
      locale: 'en',
      isDemo: true,
    }));
  if (!user) throw new Error('could not create the demo account');
  const existing = await findMembershipOfUser(db, organizationId, user.id);
  if (!existing) {
    const membershipId = uuidv7();
    await insertAgentMembership(db, organizationId, {
      id: membershipId,
      userId: user.id,
      displayName: DEMO_AGENT_DISPLAY_NAME,
    });
    return { userId: user.id, membershipId };
  }
  if (existing.displayName !== DEMO_AGENT_DISPLAY_NAME) {
    await updateMembershipDisplayName(db, organizationId, existing.id, DEMO_AGENT_DISPLAY_NAME);
  }
  return { userId: user.id, membershipId: existing.id };
};
