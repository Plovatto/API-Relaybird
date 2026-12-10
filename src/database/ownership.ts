import { and, eq, isNull } from 'drizzle-orm';
import { memberships, organizations } from './schema/index.js';

export const ownsActiveOrganizationCondition = (userId: string) =>
  and(
    eq(memberships.userId, userId),
    eq(memberships.role, 'owner'),
    isNull(organizations.deletedAt),
  );
