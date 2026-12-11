import type { z } from '../../lib/zod.js';
import type { ConversationSummarySchema, StaffMessageSchema } from '../../sockets/staff-contracts.js';
import type { StaffConversationDetailSchema } from './staff-conversation-detail.model.js';
import type {
  LastMessageRow,
  StaffConversationRow,
  StaffMessageRow,
} from './staff-conversation-detail.repository.js';
import { maskVisitorEmail } from './visitor-email-mask.js';

type StaffMessage = z.infer<typeof StaffMessageSchema>;
type ConversationSummary = z.infer<typeof ConversationSummarySchema>;
type ConversationDetail = z.infer<typeof StaffConversationDetailSchema>;

const PREVIEW_MAX_LENGTH = 140;

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

export const toPreview = (content: string): string =>
  content.replace(/\s+/gu, ' ').trim().slice(0, PREVIEW_MAX_LENGTH);

export const toStaffMessage = ({ message, author, citations }: StaffMessageRow): StaffMessage => ({
  id: message.id,
  conversationId: message.conversationId,
  authorType: message.authorType,
  author,
  isInternalNote: message.isInternalNote,
  content: message.content,
  status: message.status,
  outcome: message.outcome,
  feedback: message.feedback,
  clientId: message.clientId,
  createdAt: message.createdAt.toISOString(),
  citations: citations.map(({ ordinal, documentId, documentTitle, snippet, sourceUrl, score }) => ({
    ordinal,
    documentId,
    documentTitle,
    snippet,
    sourceUrl,
    score,
  })),
});

export const toConversationSummary = (
  { conversation, visitor, assignee }: StaffConversationRow,
  last: LastMessageRow | undefined,
): ConversationSummary => ({
  id: conversation.id,
  status: conversation.status,
  locale: conversation.locale,
  createdAt: conversation.createdAt.toISOString(),
  lastMessageAt: conversation.lastMessageAt.toISOString(),
  visitor: { id: visitor.id, name: visitor.name, hasContact: visitor.email !== null },
  assignee,
  handoffReason: conversation.handoffReason,
  handoffAt: iso(conversation.handoffAt),
  assignedAt: iso(conversation.assignedAt),
  closedAt: iso(conversation.closedAt),
  closedBy: conversation.closedBy,
  lastMessage: last
    ? {
        authorType: last.authorType,
        preview: toPreview(last.content),
        createdAt: last.createdAt.toISOString(),
      }
    : null,
});

export const toConversationDetail = (
  row: StaffConversationRow,
  last: LastMessageRow | undefined,
  maskEmail: boolean,
): ConversationDetail => {
  const { conversation, visitor } = row;
  const summary = toConversationSummary(row, last);
  return {
    ...summary,
    visitor: {
      ...summary.visitor,
      email: visitor.email !== null && maskEmail ? maskVisitorEmail(visitor.email) : visitor.email,
      consentAt: iso(visitor.consentAt),
      locale: visitor.locale,
      firstSeenAt: visitor.firstSeenAt.toISOString(),
    },
    pageUrl: conversation.pageUrl,
    visitorSeenAt: iso(conversation.visitorSeenAt),
  };
};
