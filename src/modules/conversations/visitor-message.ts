import type { Message } from '../../database/schema/index.js';
import {
  FIRST_NAME_PATTERN,
  type VisitorCitation,
  type VisitorMessage,
} from '../../sockets/visitor-contracts.js';

export type VisitorMessageRow = Pick<
  Message,
  | 'id'
  | 'conversationId'
  | 'authorType'
  | 'isInternalNote'
  | 'content'
  | 'status'
  | 'feedback'
  | 'createdAt'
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

const HUMAN_AUTHOR_TYPES: ReadonlySet<Message['authorType']> = new Set(['agent', 'system']);

const httpsOnly = (sourceUrl: string | null): string | null => {
  if (sourceUrl === null || !URL.canParse(sourceUrl)) return null;
  return new URL(sourceUrl).protocol === 'https:' ? sourceUrl : null;
};

export const toVisitorMessage = (row: VisitorMessageRow): VisitorMessage | null => {
  if (row.isInternalNote) return null;
  return {
    id: row.id,
    conversationId: row.conversationId,
    authorType: row.authorType,
    authorName: HUMAN_AUTHOR_TYPES.has(row.authorType)
      ? agentFirstName(row.agentDisplayName)
      : null,
    content: row.content,
    status: row.status,
    citations: row.citations.map(({ ordinal, documentTitle, snippet, sourceUrl }) => ({
      ordinal,
      documentTitle,
      snippet,
      sourceUrl: httpsOnly(sourceUrl),
    })),
    offerHandoff: row.offerHandoff,
    canRate: row.canRate,
    feedback: row.feedback,
    createdAt: row.createdAt.toISOString(),
  };
};

export type VisitorMessageExtras = Partial<
  Pick<VisitorMessageRow, 'agentDisplayName' | 'citations' | 'offerHandoff' | 'canRate'>
>;

export const presentVisitorMessage = (
  row: Message,
  extras: VisitorMessageExtras = {},
): VisitorMessage => {
  const view = toVisitorMessage({
    ...row,
    agentDisplayName: null,
    citations: [],
    offerHandoff: false,
    canRate: false,
    ...extras,
  });
  if (!view) throw new Error('An internal note reached the visitor serializer');
  return view;
};
