import { eq } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { memberships } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

interface DemoMembership {
  id: string;
  displayName: string | null;
}

export const findMembershipOfUser = async (
  db: Database,
  organizationId: string,
  userId: string,
): Promise<DemoMembership | undefined> => {
  const [row] = await scoped(db, organizationId).select(
    memberships,
    eq(memberships.userId, userId),
  );
  return row ? { id: row.id, displayName: row.displayName } : undefined;
};

export const insertAgentMembership = async (
  db: Database,
  organizationId: string,
  membership: { id: string; userId: string; displayName: string },
): Promise<void> => {
  await scoped(db, organizationId).insert(memberships, [{ ...membership, role: 'agent' }]);
};

export const updateMembershipDisplayName = async (
  db: Database,
  organizationId: string,
  membershipId: string,
  displayName: string,
): Promise<void> => {
  await scoped(db, organizationId).update(
    memberships,
    { displayName },
    eq(memberships.id, membershipId),
  );
};
