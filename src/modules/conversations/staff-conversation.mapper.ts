import type { Conversation, MessageAuthorType } from '../../database/schema/index.js';
import type { z } from '../../lib/zod.js';
import type { ConversationSummarySchema } from '../../sockets/staff-contracts.js';

export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;

const PREVIEW_MAX_LENGTH = 140;

export const PREVIEW_AUTHOR_TYPES = [
  'visitor',
  'ai',
  'agent',
] as const satisfies readonly MessageAuthorType[];

export interface SummaryRow {
  conversation: Conversation;
  visitorName: string | null;
  visitorEmail: string | null;
  assigneeName: string | null;
}

export interface PreviewRow {
  conversationId: string;
  authorType: MessageAuthorType;
  content: string;
  createdAt: Date;
}

const toPreview = (content: string): string =>
  Array.from(content.replace(/\s+/gu, ' ').trim()).slice(0, PREVIEW_MAX_LENGTH).join('');

const isoOrNull = (value: Date | null): string | null => (value ? value.toISOString() : null);

const toConversationSummary = (
  { conversation, visitorName, visitorEmail, assigneeName }: SummaryRow,
  preview: PreviewRow | undefined,
): ConversationSummary => ({
  id: conversation.id,
  status: conversation.status,
  locale: conversation.locale,
  createdAt: conversation.createdAt.toISOString(),
  lastMessageAt: conversation.lastMessageAt.toISOString(),
  visitor: {
    id: conversation.visitorId,
    name: visitorName,
    hasContact: visitorEmail !== null,
  },
  assignee:
    conversation.assignedTo === null
      ? null
      : { membershipId: conversation.assignedTo, displayName: assigneeName ?? '' },
  handoffReason: conversation.handoffReason,
  handoffAt: isoOrNull(conversation.handoffAt),
  assignedAt: isoOrNull(conversation.assignedAt),
  closedAt: isoOrNull(conversation.closedAt),
  closedBy: conversation.closedBy,
  lastMessage: preview
    ? {
        authorType: preview.authorType,
        preview: toPreview(preview.content),
        createdAt: preview.createdAt.toISOString(),
      }
    : null,
});

export const toConversationSummaries = (
  rows: readonly SummaryRow[],
  previews: readonly PreviewRow[],
): ConversationSummary[] => {
  const byConversation = new Map(previews.map((preview) => [preview.conversationId, preview]));
  return rows.map((row) => toConversationSummary(row, byConversation.get(row.conversation.id)));
};
