import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { decodeCursor, encodeCursor } from '../../lib/pagination.js';
import type { z } from '../../lib/zod.js';
import { toConversationDetail, toStaffMessage } from './staff-conversation-detail.mapper.js';
import type {
  StaffConversationDetailResponseSchema,
  StaffConversationMessagesResponseSchema,
} from './staff-conversation-detail.model.js';
import {
  findConversationExtras,
  listStaffMessages,
} from './staff-conversation-detail.repository.js';
import { findConversationSummary } from './staff-conversations.repository.js';
import { isDemoOrganization } from './visitor-limits.repository.js';

const DETAIL_MESSAGE_LIMIT = 100;

type DetailResponse = z.infer<typeof StaffConversationDetailResponseSchema>;
type MessagesResponse = z.infer<typeof StaffConversationMessagesResponseSchema>;

export interface StaffConversationDetailServiceDeps {
  db: Database;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

export const createStaffConversationDetailService = ({
  db,
}: StaffConversationDetailServiceDeps) => {
  const loadMessages = async (
    organizationId: string,
    conversationId: string,
    limit: number,
    cursor?: string,
  ): Promise<MessagesResponse> => {
    const before = cursor === undefined ? undefined : decodeCursor(cursor);
    const { rows, hasOlder } = await listStaffMessages(
      db,
      organizationId,
      conversationId,
      limit,
      before,
    );
    const oldest = rows[0]?.message;
    return {
      messages: rows.map(toStaffMessage),
      olderCursor:
        hasOlder && oldest ? encodeCursor({ createdAt: oldest.createdAt, id: oldest.id }) : null,
    };
  };

  const detail = async (
    organizationId: string,
    conversationId: string,
  ): Promise<DetailResponse> => {
    const [summary, extras] = await Promise.all([
      findConversationSummary(db, organizationId, conversationId),
      findConversationExtras(db, organizationId, conversationId),
    ]);
    if (!summary || !extras) throw notFound();
    const [demo, page] = await Promise.all([
      isDemoOrganization(db, organizationId),
      loadMessages(organizationId, conversationId, DETAIL_MESSAGE_LIMIT),
    ]);
    return { conversation: toConversationDetail(summary, extras, demo), ...page };
  };

  const olderMessages = async (
    organizationId: string,
    conversationId: string,
    limit: number,
    cursor?: string,
  ): Promise<MessagesResponse> => {
    if (!(await findConversationExtras(db, organizationId, conversationId))) throw notFound();
    return loadMessages(organizationId, conversationId, limit, cursor);
  };

  return { detail, olderMessages };
};

export type StaffConversationDetailService = ReturnType<
  typeof createStaffConversationDetailService
>;
