import { eq } from 'drizzle-orm';
import { DEMO_ACCOUNT_EMAIL } from '../../src/config/demo.js';
import type { Database } from '../../src/database/client.js';
import { memberships, organizations, users } from '../../src/database/schema/index.js';
import { buildMembership, buildOrganization, buildUser } from './identity-rows.js';
import { only } from './rows.js';

export interface DemoAccountRows {
  userId: string;
  organizationId: string;
}

export const seedDemoAccount = async (
  db: Database,
  { withMembership = true }: { withMembership?: boolean } = {},
): Promise<DemoAccountRows> => {
  const [existing] = await db.select().from(users).where(eq(users.email, DEMO_ACCOUNT_EMAIL));
  const user =
    existing ??
    only(
      await db
        .insert(users)
        .values(buildUser({ email: DEMO_ACCOUNT_EMAIL, name: 'Alex Rivera', isDemo: true }))
        .returning(),
    );
  await db.delete(memberships).where(eq(memberships.userId, user.id));
  const organization = only(
    await db
      .insert(organizations)
      .values(buildOrganization({ isDemo: true, name: 'Fernwood Plant Studio' }))
      .returning(),
  );
  if (withMembership) {
    await db.insert(memberships).values(buildMembership(organization.id, user.id, 'agent'));
  }
  return { userId: user.id, organizationId: organization.id };
};
