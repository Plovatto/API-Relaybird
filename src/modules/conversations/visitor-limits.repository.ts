import { and, count, eq, gte } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { conversations, messages, organizations } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export const isDemoOrganization = async (
  db: Database,
  organizationId: string,
): Promise<boolean> => {
  const [row] = await db
    .select({ isDemo: organizations.isDemo })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return row?.isDemo ?? false;
};

export const countVisitorMessagesSince = async (
  db: Database,
  organizationId: string,
  visitorId: string,
  since: Date,
): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      scoped(db, organizationId).within(
        messages,
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.visitorId, visitorId),
          eq(messages.authorType, 'visitor'),
          gte(messages.createdAt, since),
        ),
      ),
    );
  return row?.total ?? 0;
};
