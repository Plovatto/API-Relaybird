import { and, count, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  memberships,
  organizations,
  type NewMembership,
  type NewOrganization,
  type Organization,
} from '../../database/schema/index.js';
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

export const insertOrganization = async (
  db: Database,
  organization: NewOrganization,
): Promise<Organization | undefined> => {
  const [created] = await db
    .insert(organizations)
    .values(organization)
    .onConflictDoNothing({ target: organizations.slug })
    .returning();
  return created;
};

export const findOrganizationBySlug = async (
  db: Database,
  slug: string,
): Promise<Organization | undefined> => {
  const [organization] = await db.select().from(organizations).where(eq(organizations.slug, slug));
  return organization;
};

export const insertMembership = async (db: Database, membership: NewMembership): Promise<void> => {
  await db.insert(memberships).values(membership);
};

export const lockUserOrganizations = async (db: Database, userId: string): Promise<void> => {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`organizations:${userId}`}))`);
};

export const countOwnedOrganizations = async (db: Database, userId: string): Promise<number> => {
  const [row] = await db
    .select({ owned: count() })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.role, 'owner'),
        isNull(organizations.deletedAt),
      ),
    );
  return row?.owned ?? 0;
};

export const countJoinedOrganizations = async (db: Database, userId: string): Promise<number> => {
  const [row] = await db
    .select({ joined: count() })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), isNull(organizations.deletedAt)));
  return row?.joined ?? 0;
};

export const updateOrganization = async (
  db: Database,
  organizationId: string,
  changes: { [Key in 'name' | 'timezone' | 'defaultLocale']?: NewOrganization[Key] | undefined },
): Promise<Organization | undefined> => {
  const [updated] = await db
    .update(organizations)
    .set({ ...changes, updatedAt: sql`now()` })
    .where(and(eq(organizations.id, organizationId), isNull(organizations.deletedAt)))
    .returning();
  return updated;
};
