import { maskEmail } from '../../lib/mask-email.js';
import type { z } from '../../lib/zod.js';
import type { StaffMessageSchema } from '../../sockets/staff-contracts.js';
import type { StaffConversationDetailSchema } from './staff-conversation-detail.model.js';
import type {
  ConversationExtras,
  StaffMessageRow,
} from './staff-conversation-detail.repository.js';
import type { ConversationSummary } from './staff-conversation.mapper.js';

type StaffMessage = z.infer<typeof StaffMessageSchema>;
type ConversationDetail = z.infer<typeof StaffConversationDetailSchema>;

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

export const toConversationDetail = (
  summary: ConversationSummary,
  extras: ConversationExtras,
  masked: boolean,
): ConversationDetail => ({
  ...summary,
  visitor: {
    ...summary.visitor,
    email: extras.email !== null && masked ? maskEmail(extras.email) : extras.email,
    consentAt: extras.consentAt?.toISOString() ?? null,
    locale: extras.locale,
    firstSeenAt: extras.firstSeenAt.toISOString(),
  },
  pageUrl: extras.pageUrl,
  visitorSeenAt: extras.visitorSeenAt?.toISOString() ?? null,
});
