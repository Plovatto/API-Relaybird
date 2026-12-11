import { and, count, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  invites,
  memberships,
  organizations,
  type Invite,
  type NewInvite,
  type Organization,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

const pendingAt = (now: Date) =>
  and(isNull(invites.acceptedAt), isNull(invites.revokedAt), gt(invites.expiresAt, now));

export const countPendingInvites = async (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<number> => {
  const scope = scoped(db, organizationId);
  const [row] = await db
    .select({ total: count() })
    .from(invites)
    .where(scope.within(invites, pendingAt(now)));
  return row?.total ?? 0;
};

export const countMembers = async (db: Database, organizationId: string): Promise<number> => {
  const scope = scoped(db, organizationId);
  const [row] = await db
    .select({ total: count() })
    .from(memberships)
    .where(scope.within(memberships, undefined));
  return row?.total ?? 0;
};

export const countSeatsInUse = async (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<number> => {
  const [members, pending] = await Promise.all([
    countMembers(db, organizationId),
    countPendingInvites(db, organizationId, now),
  ]);
  return members + pending;
};

export const listPendingInvites = (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<Invite[]> => {
  const scope = scoped(db, organizationId);
  return db
    .select()
    .from(invites)
    .where(scope.within(invites, pendingAt(now)))
    .orderBy(desc(invites.createdAt), desc(invites.id));
};

export const insertInvite = async (
  db: Database,
  organizationId: string,
  invite: Omit<NewInvite, 'organizationId'>,
): Promise<Invite | undefined> => {
  const [row] = await scoped(db, organizationId).insert(invites, [invite]);
  return row;
};

export const revokePendingInvite = async (
  db: Database,
  organizationId: string,
  inviteId: string,
  now: Date,
): Promise<Invite | undefined> => {
  const [row] = await scoped(db, organizationId).update(
    invites,
    { revokedAt: now },
    and(eq(invites.id, inviteId), pendingAt(now)),
  );
  return row;
};

export interface InviteWithOrganization {
  invite: Invite;
  organization: Organization;
}

const pendingInviteByTokenHash = (db: Database, tokenHash: string, now: Date) =>
  db
    .select({ invite: invites, organization: organizations })
    .from(invites)
    .innerJoin(organizations, eq(organizations.id, invites.organizationId))
    .where(and(eq(invites.tokenHash, tokenHash), pendingAt(now), isNull(organizations.deletedAt)));

export const findPendingInviteByTokenHash = async (
  db: Database,
  tokenHash: string,
  now: Date,
): Promise<InviteWithOrganization | undefined> => {
  const [row] = await pendingInviteByTokenHash(db, tokenHash, now).limit(1);
  return row;
};

export const lockPendingInviteByTokenHash = async (
  db: Database,
  tokenHash: string,
  now: Date,
): Promise<InviteWithOrganization | undefined> => {
  const [row] = await pendingInviteByTokenHash(db, tokenHash, now).for('update', { of: invites });
  return row;
};

export const consumePendingInvite = async (
  db: Database,
  inviteId: string,
  userId: string,
  now: Date,
): Promise<Invite | undefined> => {
  const [row] = await db
    .update(invites)
    .set({ acceptedAt: now, acceptedBy: userId })
    .where(and(eq(invites.id, inviteId), pendingAt(now)))
    .returning();
  return row;
};
