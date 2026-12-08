import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { memberships, organizations } from '../../database/schema/index.js';
import type { OrganizationMembership } from './organizations.model.js';

export const findActiveMembership = async (
  db: Database,
  organizationId: string,
  userId: string,
): Promise<OrganizationMembership | undefined> => {
  const [row] = await db
    .select({ membershipId: memberships.id, role: memberships.role, organization: organizations })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        isNull(organizations.deletedAt),
      ),
    )
    .limit(1);
  return row;
};
