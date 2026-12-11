import { and, count, eq, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  conversations,
  memberships,
  users,
  type ConversationStatus,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export interface LockedConversation {
  status: ConversationStatus;
  assignedTo: string | null;
  visitorId: string;
}

export const lockConversation = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<LockedConversation | undefined> => {
  const [row] = await db
    .select({
      status: conversations.status,
      assignedTo: conversations.assignedTo,
      visitorId: conversations.visitorId,
    })
    .from(conversations)
    .where(scoped(db, organizationId).within(conversations, eq(conversations.id, conversationId)))
    .for('update');
  return row;
};

export const lockMembership = async (
  db: Database,
  organizationId: string,
  membershipId: string,
): Promise<void> => {
  await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.id, membershipId), eq(memberships.organizationId, organizationId)))
    .for('update');
};

export const countAssignedTo = async (
  db: Database,
  organizationId: string,
  membershipId: string,
): Promise<number> => {
  const [row] = await db
    .select({ used: count() })
    .from(conversations)
    .where(
      scoped(db, organizationId).within(
        conversations,
        and(eq(conversations.status, 'assigned'), eq(conversations.assignedTo, membershipId)),
      ),
    );
  return row?.used ?? 0;
};

export const findMemberDisplayName = async (
  db: Database,
  organizationId: string,
  membershipId: string,
): Promise<string | null> => {
  const [row] = await db
    .select({ name: sql<string | null>`coalesce(${memberships.displayName}, ${users.name})` })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.id, membershipId), eq(memberships.organizationId, organizationId)))
    .limit(1);
  return row?.name ?? null;
};
