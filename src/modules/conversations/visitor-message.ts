import type { Message } from '../../database/schema/index.js';
import {
  FIRST_NAME_PATTERN,
  type VisitorCitation,
  type VisitorMessage,
} from '../../sockets/visitor-contracts.js';

export type VisitorMessageRow = Pick<
  Message,
  'id' | 'conversationId' | 'authorType' | 'isInternalNote' | 'content' | 'status' | 'createdAt'
> & {
  agentDisplayName: string | null;
  citations: readonly VisitorCitation[];
  offerHandoff: boolean;
  canRate: boolean;
};

export const agentFirstName = (displayName: string | null): string | null => {
  const [first = ''] = (displayName ?? '').trim().split(/\s+/u);
  return FIRST_NAME_PATTERN.test(first) ? first : null;
};

export const toVisitorMessage = (row: VisitorMessageRow): VisitorMessage | null => {
  if (row.isInternalNote) return null;
  return {
    id: row.id,
    conversationId: row.conversationId,
    authorType: row.authorType,
    authorName: row.authorType === 'agent' ? agentFirstName(row.agentDisplayName) : null,
    content: row.content,
    status: row.status,
    citations: row.citations.map(({ ordinal, documentTitle, snippet, sourceUrl }) => ({
      ordinal,
      documentTitle,
      snippet,
      sourceUrl,
    })),
    offerHandoff: row.offerHandoff,
    canRate: row.canRate,
    createdAt: row.createdAt.toISOString(),
  };
};
