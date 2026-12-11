import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  memberships,
  organizations,
  recoveryCodes,
  users,
  type NewRecoveryCode,
  type NewUser,
  type User,
} from '../../database/schema/index.js';

export const insertUser = async (db: Database, user: NewUser): Promise<User | undefined> => {
  const [created] = await db
    .insert(users)
    .values(user)
    .onConflictDoNothing({ target: users.email })
    .returning();
  return created;
};

export const insertRecoveryCodes = async (db: Database, rows: NewRecoveryCode[]): Promise<void> => {
  await db.insert(recoveryCodes).values(rows);
};

export const findActiveUserByEmail = async (
  db: Database,
  email: string,
): Promise<User | undefined> => {
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, email), isNull(users.deletedAt)));
  return user;
};

export const findUserById = async (db: Database, id: string): Promise<User | undefined> => {
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), isNull(users.deletedAt)));
  return user;
};

export const listMembershipsWithOrganizations = (db: Database, userId: string) =>
  db
    .select({
      organization: organizations,
      role: memberships.role,
      membershipId: memberships.id,
      displayName: sql<string>`coalesce(${memberships.displayName}, ${users.name})`,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.userId, userId), isNull(organizations.deletedAt)))
    .orderBy(asc(organizations.createdAt), asc(organizations.id));

export const findDemoOrganizationId = async (
  db: Database,
  userId: string,
): Promise<string | undefined> => {
  const [row] = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(organizations.isDemo, true),
        isNull(organizations.deletedAt),
      ),
    )
    .orderBy(asc(organizations.createdAt), asc(organizations.id))
    .limit(1);
  return row?.organizationId;
};
