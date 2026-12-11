import type { Logger } from 'pino';
import { VISITOR_HISTORY_MESSAGES } from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import type {
  Conversation,
  ConversationStatus,
  HandoffReason,
  Message,
  MessageOutcome,
} from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import {
  VISITOR_EVENTS,
  type VisitorMessage,
  type VisitorMessageSendAck,
} from '../../sockets/visitor-contracts.js';
import type { VisitorMessageHandler } from '../../sockets/visitor-namespace.js';
import type { AnswerEngine, AnswerResult } from '../assistant/answer-engine.js';
import { getAssistantSettings } from '../assistant/assistant.service.js';
import { normalizeQuestion } from '../assistant/normalize-question.js';
import { refundAiMessage } from '../assistant/quota.js';
import type { HistoryMessage } from '../assistant/prompt.js';
import type { VisitorContext } from '../widget/visitor-auth.js';
import { isFallback, isRateable } from './answer-outcomes.js';
import { createDeltaGate } from './answer-stream.js';
import { insertCitations } from './citations.repository.js';
import type { ConversationRealtime } from './conversation-events.js';
import { createConversationQueue } from './conversation-queue.js';
import { lockConversationStatus, touchLastMessage } from './conversations.repository.js';
import type { ConversationsService } from './conversations.service.js';
import {
  deleteStreamingMessage,
  finalizeAiMessage,
  findMessageByClientId,
  findPreviousAiOutcome,
  insertStreamingAiMessage,
  insertVisitorMessage,
  listConversationTurns,
  type ConversationTurn,
} from './messages.repository.js';
import { noopInactivityPoke, type InactivityPoke } from './inactivity-poke.js';
import type { SystemMessageKey } from './system-messages.js';
import { insertUnansweredQuestion } from './unanswered.repository.js';
import { createVisitorChangeEvents } from './visitor-change-events.js';
import type { VisitorMessageLimits } from './visitor-message-limits.js';
import { presentVisitorMessage as present } from './visitor-message.js';

export interface VisitorMessagesDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  engine: Pick<AnswerEngine, 'answer'>;
  conversations: ConversationsService;
  realtime: ConversationRealtime;
  limits: VisitorMessageLimits;
  inactivity?: Pick<InactivityPoke, 'poke'>;
}

export interface SendVisitorMessageInput {
  visitor: VisitorContext;
  address: string | undefined;
  content: string;
  clientId: string;
  pageUrl?: string | undefined;
}

export interface VisitorReply {
  answer: VisitorMessage | null;
  status: ConversationStatus;
}

export interface SentVisitorMessage {
  message: VisitorMessage;
  reply: Promise<VisitorReply>;
}

type SettledAnswer = Pick<
  AnswerResult,
  'outcome' | 'answer' | 'citations' | 'tokensIn' | 'tokensOut'
> & { latencyMs: number };

interface StoredVisitorMessage {
  conversation: Conversation;
  row: Message;
  created: boolean;
  opened: boolean;
}

interface AnswerJob {
  visitor: VisitorContext;
  conversation: Conversation;
  question: Message;
}

const ESCALATION_REASONS: Partial<Record<MessageOutcome, HandoffReason>> = {
  quota_exceeded: 'quota',
  ai_unavailable: 'ai_unavailable',
};

const errorNameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');

const toHistory = ({ authorType, content }: ConversationTurn): HistoryMessage => ({
  role: authorType === 'visitor' ? 'user' : 'assistant',
  content,
});

const socketFailure = (error: unknown): VisitorMessageSendAck => {
  if (error instanceof AppError) {
    if (error.code === 'RATE_LIMITED') {
      const retryAfterSeconds = error.details?.['retryAfterSeconds'];
      return {
        ok: false,
        code: 'RATE_LIMITED',
        ...(typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0
          ? { retryAfterSeconds: Math.ceil(retryAfterSeconds) }
          : {}),
      };
    }
    if (error.code === 'VALIDATION_FAILED' || error.code === 'NOT_FOUND') {
      return { ok: false, code: error.code };
    }
  }
  return { ok: false, code: 'INTERNAL_ERROR' };
};

export const createVisitorMessagesService = ({
  db,
  clock,
  logger,
  engine,
  conversations,
  realtime,
  limits,
  inactivity = noopInactivityPoke,
}: VisitorMessagesDeps) => {
  const queue = createConversationQueue();
  const staff = createVisitorChangeEvents({ db, logger, realtime });

  const publish = (visitorId: string, event: string, payload: unknown): void => {
    realtime.publishToVisitor(visitorId, event, payload);
  };

  const sanitized = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger.error({ errorName: errorNameOf(error) }, 'visitor message failed');
      throw new AppError(500, 'INTERNAL_ERROR', messages.INTERNAL_ERROR);
    }
  };

  const openConversation = async (visitor: VisitorContext, pageUrl: string | undefined) => {
    const { organizationId, visitorId, locale } = visitor;
    try {
      return await conversations.create(db, organizationId, {
        visitorId,
        locale,
        ...(pageUrl === undefined ? {} : { pageUrl }),
      });
    } catch (error) {
      const raced = await conversations.findOpen(db, organizationId, visitorId);
      if (!raced) throw error;
      return raced;
    }
  };

  const storeVisitorMessage = async (
    conversation: Conversation,
    {
      clientId,
      content,
      pageUrl,
    }: Pick<SendVisitorMessageInput, 'clientId' | 'content' | 'pageUrl'>,
    opened: boolean,
  ): Promise<StoredVisitorMessage | null> => {
    const { organizationId, id: conversationId } = conversation;
    const now = clock();
    try {
      return await db.transaction(async (tx) => {
        const status = await lockConversationStatus(tx, organizationId, conversationId);
        if (status === undefined || status === 'closed') return null;
        const row = await insertVisitorMessage(tx, organizationId, {
          conversationId,
          clientId,
          content,
          now,
        });
        await touchLastMessage(tx, organizationId, conversationId, now, pageUrl);
        return { conversation: { ...conversation, status }, row, created: true, opened };
      });
    } catch (error) {
      const existing = await findMessageByClientId(db, organizationId, conversationId, clientId);
      if (!existing) throw error;
      return { conversation, row: existing, created: false, opened: false };
    }
  };

  const placeVisitorMessage = async (
    input: SendVisitorMessageInput,
    known: Conversation | undefined,
  ): Promise<StoredVisitorMessage> => {
    const stored = await storeVisitorMessage(
      known ?? (await openConversation(input.visitor, input.pageUrl)),
      input,
      known === undefined,
    );
    if (stored) return stored;
    const reopened = await storeVisitorMessage(
      await openConversation(input.visitor, input.pageUrl),
      input,
      true,
    );
    if (!reopened) throw new Error('A new conversation closed before its first message');
    return reopened;
  };

  const moveToWaiting = async (
    { visitor, conversation }: AnswerJob,
    reason: HandoffReason,
    announcement: SystemMessageKey,
  ): Promise<{ moved: boolean; system: Message | null }> => {
    try {
      const system = await db.transaction(async (tx) => {
        await conversations.transition(tx, {
          organizationId: visitor.organizationId,
          conversationId: conversation.id,
          from: 'ai',
          to: 'waiting',
          reason,
          handoffEnabled: true,
        });
        return conversations.recordSystemMessage(
          tx,
          visitor.organizationId,
          conversation.id,
          announcement,
        );
      });
      return { moved: true, system };
    } catch (error) {
      if (error instanceof AppError && error.code === 'INVALID_TRANSITION') {
        return { moved: false, system: null };
      }
      throw error;
    }
  };

  const announceWaiting = (visitorId: string): void => {
    publish(visitorId, VISITOR_EVENTS.conversationStatus, { status: 'waiting' });
  };

  const publishQueued = async ({ visitor, conversation }: AnswerJob, system: Message | null) => {
    if (system) staff.messageStored(system);
    await staff.conversationChanged(visitor.organizationId, conversation.id, 'queued');
  };

  const escalate = async (job: AnswerJob, reason: HandoffReason): Promise<boolean> => {
    try {
      const { moved, system } = await moveToWaiting(job, reason, 'queued_automatically');
      if (moved) await publishQueued(job, system);
      return moved;
    } catch (error) {
      logger.error({ errorName: errorNameOf(error) }, 'visitor conversation escalation failed');
      return false;
    }
  };

  const settleHandoffRequest = async (
    job: AnswerJob,
    streamingId: string,
  ): Promise<VisitorReply> => {
    const { visitor } = job;
    await deleteStreamingMessage(db, visitor.organizationId, streamingId);
    const { moved, system } = await moveToWaiting(job, 'expression', 'handoff_requested');
    if (system) publish(visitor.visitorId, VISITOR_EVENTS.messageNew, present(system));
    if (moved) {
      announceWaiting(visitor.visitorId);
      await publishQueued(job, system);
    }
    return { answer: null, status: moved ? 'waiting' : job.conversation.status };
  };

  const refundQuietly = async (organizationId: string): Promise<void> => {
    try {
      await refundAiMessage(db, organizationId, clock());
    } catch (error) {
      logger.error({ errorName: errorNameOf(error) }, 'visitor answer refund failed');
    }
  };

  const settleAnswer = async (
    job: AnswerJob,
    streamingId: string,
    result: SettledAnswer,
    handoffEnabled: boolean,
  ): Promise<VisitorReply> => {
    const { visitor, conversation, question } = job;
    const { organizationId } = visitor;
    const previous = await findPreviousAiOutcome(db, organizationId, conversation.id);
    const unanswered = isFallback(result.outcome);
    const stored = await db.transaction(async (tx) => {
      const status = await lockConversationStatus(tx, organizationId, conversation.id);
      if (status !== 'ai') {
        await deleteStreamingMessage(tx, organizationId, streamingId);
        return { settled: false, status: status ?? 'closed' } as const;
      }
      const row = await finalizeAiMessage(tx, organizationId, streamingId, {
        content: result.answer,
        outcome: result.outcome,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
        latencyMs: result.latencyMs,
      });
      await touchLastMessage(tx, organizationId, conversation.id, clock());
      const citations = await insertCitations(tx, organizationId, row.id, result.citations);
      if (unanswered) {
        await insertUnansweredQuestion(
          tx,
          organizationId,
          question.id,
          normalizeQuestion(question.content),
          clock(),
        );
      }
      return { settled: true, row, citations } as const;
    });
    if (!stored.settled) return { answer: null, status: stored.status };
    const answer = present(stored.row, {
      citations: stored.citations,
      offerHandoff: handoffEnabled && unanswered && isFallback(previous),
      canRate: isRateable(result.outcome),
    });
    publish(visitor.visitorId, VISITOR_EVENTS.messageDone, answer);
    staff.messageStored(stored.row, stored.citations);
    await staff.conversationChanged(organizationId, conversation.id, 'message');
    const reason = ESCALATION_REASONS[result.outcome];
    if (reason !== undefined && handoffEnabled && (await escalate(job, reason))) {
      announceWaiting(visitor.visitorId);
      return { answer, status: 'waiting' };
    }
    return { answer, status: 'ai' };
  };

  const respond = async (job: AnswerJob): Promise<VisitorReply> => {
    const { visitor, conversation, question } = job;
    const { organizationId, visitorId } = visitor;
    const current = await conversations.findOpen(db, organizationId, visitorId);
    if (current?.id !== conversation.id) return { answer: null, status: 'closed' };
    if (current.status !== 'ai') return { answer: null, status: current.status };
    const settings = await getAssistantSettings(db, organizationId);
    const settling: AnswerJob = { ...job, conversation: current };
    const startedAt = clock().getTime();
    let streamingId: string | undefined;
    let result: AnswerResult | undefined;
    publish(visitorId, VISITOR_EVENTS.typing, { isTyping: true, by: 'ai' });
    try {
      const streaming = await insertStreamingAiMessage(
        db,
        organizationId,
        conversation.id,
        clock(),
      );
      streamingId = streaming.id;
      const gate = createDeltaGate((text) => {
        publish(visitorId, VISITOR_EVENTS.messageDelta, { messageId: streaming.id, text });
        staff.messageDelta(conversation.id, streaming.id, text);
      });
      const history = await listConversationTurns(
        db,
        organizationId,
        conversation.id,
        question.id,
        VISITOR_HISTORY_MESSAGES,
      );
      result = await engine.answer({
        organizationId,
        question: question.content,
        history: history.map(toHistory),
        locale: conversation.locale,
        useCache: true,
        onDelta: gate.push,
      });
      return result.outcome === 'handoff_requested'
        ? await settleHandoffRequest(settling, streaming.id)
        : await settleAnswer(
            settling,
            streaming.id,
            { ...result, latencyMs: result.timings.totalMs },
            settings.handoffEnabled,
          );
    } catch (error) {
      if (streamingId === undefined) throw error;
      logger.error({ errorName: errorNameOf(error) }, 'visitor answer failed');
      if (result?.outcome === 'answered') await refundQuietly(organizationId);
      try {
        return await settleAnswer(
          settling,
          streamingId,
          {
            outcome: 'ai_unavailable',
            answer: settings.fallback[conversation.locale],
            citations: [],
            tokensIn: 0,
            tokensOut: 0,
            latencyMs: clock().getTime() - startedAt,
          },
          settings.handoffEnabled,
        );
      } catch (fallbackError) {
        await deleteStreamingMessage(db, organizationId, streamingId).catch(() => undefined);
        throw fallbackError;
      }
    } finally {
      publish(visitorId, VISITOR_EVENTS.typing, { isTyping: false, by: 'ai' });
    }
  };

  const submit = (input: SendVisitorMessageInput): Promise<SentVisitorMessage> =>
    sanitized(async () => {
      const { visitor, address } = input;
      const { organizationId, visitorId } = visitor;
      const open = await conversations.findOpen(db, organizationId, visitorId);
      if (open) {
        const replay = await findMessageByClientId(db, organizationId, open.id, input.clientId);
        if (replay) {
          return {
            message: present(replay),
            reply: Promise.resolve({ answer: null, status: open.status }),
          };
        }
      }
      await limits.assertAllowed({ organizationId, visitorId, address });
      const { conversation, row, created, opened } = await placeVisitorMessage(input, open);
      const message = present(row);
      if (!created) {
        return { message, reply: Promise.resolve({ answer: null, status: conversation.status }) };
      }
      publish(visitorId, VISITOR_EVENTS.messageNew, message);
      staff.messageStored(row);
      if (opened) inactivity.poke();
      await staff.conversationChanged(
        organizationId,
        conversation.id,
        opened ? 'created' : 'message',
      );
      if (conversation.status !== 'ai') {
        return { message, reply: Promise.resolve({ answer: null, status: conversation.status }) };
      }
      const job: AnswerJob = { visitor, conversation, question: row };
      const reply = queue.run(conversation.id, () => sanitized(() => respond(job)));
      void reply.catch(() => undefined);
      return { message, reply };
    });

  const handleSocketMessage: VisitorMessageHandler = async ({ visitor, address, message }) => {
    try {
      const sent = await submit({ visitor, address, ...message });
      return { ok: true, message: sent.message };
    } catch (error) {
      return socketFailure(error);
    }
  };

  return { submit, handleSocketMessage };
};

export type VisitorMessagesService = ReturnType<typeof createVisitorMessagesService>;
