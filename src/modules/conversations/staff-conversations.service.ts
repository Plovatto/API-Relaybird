import type { Database } from '../../database/client.js';
import { decodeCursor, toPage } from '../../lib/pagination.js';
import type {
  InboxCounts,
  StaffConversationsQuery,
  StaffConversationsResponse,
} from './staff-conversations.model.js';
import {
  countConversations,
  inboxSortValue,
  listConversations,
  loadSummaries,
} from './staff-conversations.repository.js';

export interface StaffViewer {
  organizationId: string;
  membershipId: string;
}

export const createStaffConversationsService = (db: Database) => {
  const list = async (
    { organizationId, membershipId }: StaffViewer,
    { tab, q, limit, cursor }: StaffConversationsQuery,
  ): Promise<StaffConversationsResponse> => {
    const rows = await listConversations(db, organizationId, {
      tab,
      membershipId,
      q,
      limit,
      cursor: cursor ? decodeCursor(cursor) : undefined,
    });
    const page = toPage(rows, limit, (row) => ({
      createdAt: inboxSortValue(tab, row),
      id: row.conversation.id,
    }));
    return {
      items: await loadSummaries(db, organizationId, page.items),
      nextCursor: page.nextCursor,
    };
  };

  const counts = ({ organizationId, membershipId }: StaffViewer): Promise<InboxCounts> =>
    countConversations(db, organizationId, membershipId);

  return { list, counts };
};

export type StaffConversationsService = ReturnType<typeof createStaffConversationsService>;
