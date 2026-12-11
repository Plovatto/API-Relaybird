import { maskEmail } from '../../lib/mask-email.js';
import { csvRow } from './csv.js';
import type { ExportConversationRow, ExportMessageRow } from './exports.repository.js';

const CONVERSATION_CSV_COLUMNS = [
  'conversation_id',
  'conversation_created_at',
  'status',
  'closed_by',
  'handoff_reason',
  'visitor_locale',
  'visitor_name',
  'visitor_email',
  'page_url',
  'message_id',
  'message_created_at',
  'author_type',
  'author_name',
  'is_internal_note',
  'content',
] as const;

export const conversationCsvHeader = (): string => csvRow(CONVERSATION_CSV_COLUMNS);

const authorNameOf = (
  message: ExportMessageRow,
  conversation: ExportConversationRow,
  memberNames: ReadonlyMap<string, string>,
): string | null => {
  if (message.authorType === 'visitor') return conversation.visitorName;
  if (message.authorMembershipId === null) return null;
  return memberNames.get(message.authorMembershipId) ?? null;
};

export const conversationCsvRows = (
  conversation: ExportConversationRow,
  conversationMessages: readonly ExportMessageRow[],
  memberNames: ReadonlyMap<string, string>,
  maskEmails: boolean,
): string[] =>
  conversationMessages.map((message) =>
    csvRow([
      conversation.id,
      conversation.createdAt.toISOString(),
      conversation.status,
      conversation.closedBy,
      conversation.handoffReason,
      conversation.locale,
      conversation.visitorName,
      maskEmails && conversation.visitorEmail !== null
        ? maskEmail(conversation.visitorEmail)
        : conversation.visitorEmail,
      conversation.pageUrl,
      message.id,
      message.createdAt.toISOString(),
      message.authorType,
      authorNameOf(message, conversation, memberNames),
      message.isInternalNote,
      message.content,
    ]),
  );
