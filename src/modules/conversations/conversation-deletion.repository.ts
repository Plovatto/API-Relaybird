import { count, eq } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { conversations, messages, visitors } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export const countConversationMessages = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(messages)
    .where(
      scoped(db, organizationId).within(messages, eq(messages.conversationId, conversationId)),
    );
  return row?.total ?? 0;
};

export const deleteConversationRow = async (
  db: Database,
  organizationId: string,
  conversationId: string,
): Promise<void> => {
  await scoped(db, organizationId).remove(conversations, eq(conversations.id, conversationId));
};

export const deleteVisitorWithoutConversations = async (
  db: Database,
  organizationId: string,
  visitorId: string,
): Promise<boolean> => {
  const scope = scoped(db, organizationId);
  await db
    .select({ id: visitors.id })
    .from(visitors)
    .where(scope.within(visitors, eq(visitors.id, visitorId)))
    .for('update');
  const [remaining] = await db
    .select({ total: count() })
    .from(conversations)
    .where(scope.within(conversations, eq(conversations.visitorId, visitorId)));
  if ((remaining?.total ?? 0) > 0) return false;
  const removed = await scope.remove(visitors, eq(visitors.id, visitorId));
  return removed.length > 0;
};
