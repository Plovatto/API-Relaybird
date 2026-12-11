import { v7 as uuidv7 } from 'uuid';
import { VISITOR_TOKEN } from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import type {
  ConversationCloser,
  ConversationStatus,
  HandoffReason,
  MessageFeedback,
  MessageOutcome,
} from '../../database/schema/index.js';
import { generateVisitorToken, hashToken } from '../../lib/tokens.js';
import { normalizeQuestion } from '../assistant/normalize-question.js';
import {
  ANSWERED_SAMPLES,
  HANDOFF_SAMPLES,
  OPEN_AI_SAMPLE,
  UNANSWERED_SAMPLES,
  WAITING_SAMPLES,
  type SampleLocale,
} from './sample-conversation-fixtures.js';
import {
  findDocumentIdsByTitle,
  insertSampleRows,
  type SampleRows,
} from './sample-conversations.repository.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MESSAGE_GAP_MS = 90_000;
const AGENT_JOIN_DELAY_MS = 4 * MINUTE_MS;
const CLOSED_SPACING_MS = 1.3 * DAY_MS;
const CLOSED_BASE_AGE_MS = 2 * HOUR_MS;
const CLOSED_AGE_STEP_MS = HOUR_MS;
const SPREAD_STRIDE = 5;
const PAGE_URL = 'https://fernwood.example/shop';

interface MessageDraft {
  authorType: 'visitor' | 'ai' | 'agent' | 'system';
  content: string;
  afterMs?: number;
  outcome?: MessageOutcome;
  feedback?: MessageFeedback | null;
  citation?: { documentTitle: string; snippet: string };
  unansweredQuestion?: string;
  byAgent?: boolean;
}

interface ConversationDraft {
  startMs: number;
  gapMs?: number;
  locale: SampleLocale;
  status: ConversationStatus;
  messages: MessageDraft[];
  handoff?: { reason: HandoffReason; atMessage: number };
  assignedAtMessage?: number;
  closedBy?: ConversationCloser;
  contact?: { name: string; email: string } | null;
}

interface SampleConversationsInput {
  organizationId: string;
  agentMembershipId: string;
  now: Date;
}

const visitorMessage = (content: string): MessageDraft => ({ authorType: 'visitor', content });

const systemMessage = (content: string, extra: Partial<MessageDraft> = {}): MessageDraft => ({
  authorType: 'system',
  content,
  ...extra,
});

const answeredMessages = (index: number): MessageDraft[] => {
  const sample = ANSWERED_SAMPLES[index];
  if (!sample) return [];
  const closing = index % 2 === 0 ? [systemMessage('closed_by_visitor')] : [];
  return [
    visitorMessage(sample.question),
    {
      authorType: 'ai',
      content: sample.answer,
      outcome: 'answered',
      feedback: sample.feedback,
      citation: { documentTitle: sample.documentTitle, snippet: sample.snippet },
    },
    ...closing,
  ];
};

const closedDrafts = (): Omit<ConversationDraft, 'startMs'>[] => [
  ...ANSWERED_SAMPLES.map(({ locale }, index) => ({
    locale,
    status: 'closed' as const,
    messages: answeredMessages(index),
    closedBy: index % 2 === 0 ? ('visitor' as const) : ('system' as const),
  })),
  ...UNANSWERED_SAMPLES.map(({ locale, question, reply }) => ({
    locale,
    status: 'closed' as const,
    messages: [
      visitorMessage(question),
      {
        authorType: 'ai' as const,
        content: reply,
        outcome: 'no_match' as const,
        unansweredQuestion: normalizeQuestion(question),
      },
    ],
    closedBy: 'system' as const,
  })),
  ...HANDOFF_SAMPLES.map((sample) => ({
    locale: sample.locale,
    status: 'closed' as const,
    messages: [
      visitorMessage(sample.question),
      { authorType: 'ai' as const, content: sample.aiReply, outcome: 'fallback' as const },
      visitorMessage(sample.humanRequest),
      systemMessage('handoff_requested'),
      systemMessage('agent_joined', { byAgent: true, afterMs: AGENT_JOIN_DELAY_MS }),
      { authorType: 'agent' as const, content: sample.agentReply, byAgent: true },
      visitorMessage(sample.thanks),
      systemMessage('closed_by_agent', { byAgent: true }),
    ],
    handoff: { reason: 'visitor_request' as const, atMessage: 3 },
    assignedAtMessage: 4,
    closedBy: 'agent' as const,
  })),
];

const waitingDrafts = (nowMs: number): ConversationDraft[] =>
  WAITING_SAMPLES.map((sample, index) => ({
    startMs: nowMs - (index === 0 ? 16 : 9) * MINUTE_MS,
    gapMs: MINUTE_MS,
    locale: sample.locale,
    status: 'waiting',
    messages: [
      visitorMessage(sample.question),
      { authorType: 'ai', content: sample.aiReply, outcome: 'fallback' },
      visitorMessage(sample.humanRequest),
      systemMessage('handoff_requested'),
    ],
    handoff: { reason: 'visitor_request', atMessage: 3 },
    contact: sample.contact,
  }));

const openDraft = (nowMs: number): ConversationDraft => ({
  startMs: nowMs - 40 * MINUTE_MS,
  locale: OPEN_AI_SAMPLE.locale,
  status: 'ai',
  messages: [
    visitorMessage(OPEN_AI_SAMPLE.question),
    { authorType: 'ai', content: OPEN_AI_SAMPLE.reply, outcome: 'fallback' },
  ],
});

const buildDrafts = (nowMs: number): ConversationDraft[] => {
  const closed = closedDrafts();
  return [
    ...closed.map((draft, index) => ({
      ...draft,
      startMs:
        nowMs -
        CLOSED_BASE_AGE_MS -
        (index % 4) * CLOSED_AGE_STEP_MS -
        ((index * SPREAD_STRIDE) % closed.length) * CLOSED_SPACING_MS,
    })),
    ...waitingDrafts(nowMs),
    openDraft(nowMs),
  ];
};

const appendDraft = (
  rows: SampleRows,
  draft: ConversationDraft,
  index: number,
  { agentMembershipId }: SampleConversationsInput,
  documentIds: Map<string, string>,
): void => {
  const visitorId = uuidv7();
  const conversationId = uuidv7();
  const gap = draft.gapMs ?? MESSAGE_GAP_MS;
  let cursor = draft.startMs;
  const times = draft.messages.map((message, position) => {
    cursor += position === 0 ? 0 : (message.afterMs ?? gap);
    return new Date(cursor);
  });
  const startedAt = new Date(draft.startMs);
  const lastAt = times.at(-1) ?? startedAt;
  const handoffAt = draft.handoff ? (times[draft.handoff.atMessage] ?? null) : null;
  const assignedAt =
    draft.assignedAtMessage === undefined ? null : (times[draft.assignedAtMessage] ?? null);
  rows.visitors.push({
    id: visitorId,
    tokenHash: hashToken(generateVisitorToken()),
    locale: draft.locale,
    firstSeenAt: startedAt,
    lastSeenAt: lastAt,
    expiresAt: new Date(lastAt.getTime() + VISITOR_TOKEN.ttlMs),
    name: draft.contact?.name ?? null,
    email: draft.contact?.email ?? null,
    consentAt: draft.contact ? startedAt : null,
  });
  rows.conversations.push({
    id: conversationId,
    visitorId,
    status: draft.status,
    locale: draft.locale,
    assignedTo: assignedAt ? agentMembershipId : null,
    handoffReason: draft.handoff?.reason ?? null,
    handoffAt,
    firstHandoffAt: handoffAt,
    assignedAt,
    firstAssignedAt: assignedAt,
    closedAt: draft.closedBy ? lastAt : null,
    closedBy: draft.closedBy ?? null,
    lastMessageAt: lastAt,
    pageUrl: PAGE_URL,
    createdAt: startedAt,
    updatedAt: lastAt,
  });
  draft.messages.forEach((message, position) => {
    const messageId = uuidv7();
    const createdAt = times[position] ?? startedAt;
    const isAi = message.authorType === 'ai';
    rows.messages.push({
      id: messageId,
      conversationId,
      authorType: message.authorType,
      authorMembershipId: message.byAgent ? agentMembershipId : null,
      content: message.content,
      status: 'final',
      feedback: message.feedback ?? null,
      outcome: message.outcome ?? null,
      tokensIn: isAi ? 420 + index * 7 : null,
      tokensOut: isAi ? 60 + index * 3 : null,
      latencyMs: isAi ? 900 + index * 40 : null,
      createdAt,
    });
    if (message.citation) {
      const documentId = documentIds.get(message.citation.documentTitle);
      if (!documentId) {
        throw new Error(`the sample document "${message.citation.documentTitle}" is not seeded`);
      }
      rows.citations.push({
        id: uuidv7(),
        messageId,
        documentId,
        documentTitle: message.citation.documentTitle,
        sourceUrl: null,
        ordinal: 0,
        snippet: message.citation.snippet,
        score: 0.9 - (index % 5) * 0.03,
      });
    }
    if (message.unansweredQuestion !== undefined) {
      rows.unansweredQuestions.push({
        id: uuidv7(),
        messageId,
        normalizedText: message.unansweredQuestion,
        createdAt,
      });
    }
  });
};

export const insertSampleConversations = async (
  db: Database,
  input: SampleConversationsInput,
): Promise<number> => {
  const documentIds = await findDocumentIdsByTitle(db, input.organizationId);
  const rows: SampleRows = {
    visitors: [],
    conversations: [],
    messages: [],
    citations: [],
    unansweredQuestions: [],
  };
  const drafts = buildDrafts(input.now.getTime());
  drafts.forEach((draft, index) => {
    appendDraft(rows, draft, index, input, documentIds);
  });
  await insertSampleRows(db, input.organizationId, rows);
  return drafts.length;
};
