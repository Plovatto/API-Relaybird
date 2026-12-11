import { and, eq, isNotNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { conversations } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export const lockAssignedConversationIds = async (
  db: Database,
  organizationId: string,
  membershipId: string,
): Promise<string[]> => {
  const rows = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      scoped(db, organizationId).within(
        conversations,
        and(eq(conversations.status, 'assigned'), eq(conversations.assignedTo, membershipId)),
      ),
    )
    .for('update');
  return rows.map((row) => row.id);
};

export interface AssignedMembership {
  organizationId: string;
  membershipId: string;
}

export const listMembershipsWithAssigned = (db: Database): Promise<AssignedMembership[]> =>
  db
    .selectDistinct({
      organizationId: conversations.organizationId,
      membershipId: conversations.assignedTo,
    })
    .from(conversations)
    .where(and(eq(conversations.status, 'assigned'), isNotNull(conversations.assignedTo)))
    .then((rows) =>
      rows.flatMap(({ organizationId, membershipId }) =>
        membershipId === null ? [] : [{ organizationId, membershipId }],
      ),
    );
