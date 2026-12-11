import { PageQuerySchema, pageResponseSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import { ConversationSummarySchema } from '../../sockets/staff-contracts.js';

const INBOX_TABS = ['queue', 'mine', 'all', 'closed'] as const;

export type InboxTab = (typeof INBOX_TABS)[number];

export const StaffConversationsParamsSchema = z.object({ orgId: z.uuid() });

export const StaffConversationsQuerySchema = PageQuerySchema.extend({
  tab: z.enum(INBOX_TABS).default('queue'),
  q: z.string().trim().min(2).max(100).optional(),
});

export const StaffConversationsResponseSchema = pageResponseSchema(ConversationSummarySchema);

export const InboxCountsSchema = z.object({
  queue: z.number().int().nonnegative(),
  mine: z.number().int().nonnegative(),
  all: z.number().int().nonnegative(),
  closed: z.number().int().nonnegative(),
});

export type StaffConversationsQuery = z.infer<typeof StaffConversationsQuerySchema>;
export type StaffConversationsResponse = z.infer<typeof StaffConversationsResponseSchema>;
export type InboxCounts = z.infer<typeof InboxCountsSchema>;

export interface InboxFilters {
  tab: InboxTab;
  membershipId: string;
  q?: string | undefined;
  cursor?: { createdAt: Date; id: string } | undefined;
  limit: number;
}
