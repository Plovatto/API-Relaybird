import { eq } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { memberships, users, type Role } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { MemberRecord } from './members.model.js';

const memberColumns = {
  id: memberships.id,
  userId: memberships.userId,
  name: users.name,
  email: users.email,
  role: memberships.role,
  createdAt: memberships.createdAt,
};

export const listMembers = (db: Database, organizationId: string): Promise<MemberRecord[]> =>
  db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(scoped(db, organizationId).within(memberships, undefined))
    .orderBy(memberships.createdAt, memberships.id);

export const findMember = async (
  db: Database,
  organizationId: string,
  memberId: string,
): Promise<MemberRecord | undefined> => {
  const [row] = await db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(scoped(db, organizationId).within(memberships, eq(memberships.id, memberId)))
    .limit(1);
  return row;
};

export const updateMemberRole = async (
  db: Database,
  organizationId: string,
  memberId: string,
  role: Role,
  now: Date,
): Promise<boolean> => {
  const updated = await scoped(db, organizationId).update(
    memberships,
    { role, updatedAt: now },
    eq(memberships.id, memberId),
  );
  return updated.length > 0;
};

export const deleteMember = async (
  db: Database,
  organizationId: string,
  memberId: string,
): Promise<boolean> => {
  const removed = await scoped(db, organizationId).remove(
    memberships,
    eq(memberships.id, memberId),
  );
  return removed.length > 0;
};
