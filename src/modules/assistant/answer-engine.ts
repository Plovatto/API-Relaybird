import type { Logger } from 'pino';
import {
  GENERATION,
  QUERY_EMBEDDING_TIMEOUT_MS,
  type ANSWER_OUTCOMES,
} from '../../config/assistant.js';
import type { Database } from '../../database/client.js';
import { getKbVersion } from '../../database/kb-version.js';
import type { Locale } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { systemTimers, type Timers } from '../../lib/timers.js';
import { hasLlmCapacity, reservePlatformCalls, reserveLlmCall } from '../../llm/platform-guard.js';
import type { LlmMessage, LlmProvider } from '../../llm/types.js';
import { searchChunks, type ChunkMatch } from '../retrieval/search.js';
import type { AnswerCacheKey } from './answer-cache.repository.js';
import {
  questionHashOf,
  readCachedAnswer,
  storeCachedAnswer,
  type CachedAnswer,
} from './answer-cache.js';
import { isHandoffRequest } from './handoff.js';
import { addUsage, classifyFailure, estimateUsage, NO_USAGE, runModelCall } from './model-call.js';
import { buildAnswerMessages, type HistoryMessage } from './prompt.js';
import {
  addTokens,
  hasAiMessageQuota,
  refundAiMessage,
  reserveAiMessage,
  type TokenUsage,
} from './quota.js';
import { getAssistantSettings } from './assistant.service.js';
import { resolveStandaloneQuestion, type RewriteState } from './standalone-question.js';
import { validateAnswer, type Citation, type ValidationSource } from './validation.js';

export type AnswerOutcome = (typeof ANSWER_OUTCOMES)[number];

export interface AnswerRequest {
  organizationId: string;
  question: string;
  history: readonly HistoryMessage[];
  locale: Locale;
  useCache: boolean;
  onDelta?: (text: string) => void;
}

interface RetrievedChunk extends ChunkMatch {
  passedThreshold: boolean;
}

interface AnswerTimings {
  rewriteMs: number;
  searchMs: number;
  generationMs: number;
  totalMs: number;
}

export interface AnswerResult {
  outcome: AnswerOutcome;
  answer: string;
  handoff: boolean;
  standaloneQuestion: string;
  chunks: RetrievedChunk[];
  citations: Citation[];
  threshold: number;
  timings: AnswerTimings;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
}

export interface AnswerEngineDeps {
  db: Database;
  llm: LlmProvider;
  clock: Clock;
  logger: Logger;
  limits: { platformDailyLlmLimit: number; platformDailyEmbedLimit: number };
  timers?: Timers;
  monotonic?: () => number;
}

interface RunState {
  standaloneQuestion: string;
  rewrite: RewriteState | 'none';
  chunks: RetrievedChunk[];
  model: string | null;
  usage: TokenUsage;
  timings: Omit<AnswerTimings, 'totalMs'>;
}

type Generation =
  | { kind: 'answered'; text: string; citations: Citation[] }
  | { kind: 'fallback' }
  | { kind: 'unavailable' };

const errorNameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');

export const createAnswerEngine = (deps: AnswerEngineDeps) => {
  const { db, llm, clock, logger, limits } = deps;
  const timers = deps.timers ?? systemTimers;
  const monotonic = deps.monotonic ?? (() => performance.now());
  const reserveAttempt = () => reserveLlmCall(db, clock(), limits.platformDailyLlmLimit);

  const timed = async <T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> => {
    const startedAt = monotonic();
    const value = await work();
    return { value, ms: Math.round(monotonic() - startedAt) };
  };

  const embedQuery = async (question: string): Promise<number[] | undefined> => {
    const deadline = new AbortController();
    const cancelDeadline = timers.set(() => {
      deadline.abort();
    }, QUERY_EMBEDDING_TIMEOUT_MS);
    const expired = new Promise<undefined>((resolve) => {
      deadline.signal.addEventListener(
        'abort',
        () => {
          resolve(undefined);
        },
        { once: true },
      );
    });
    const embedded = llm.embed([question], { purpose: 'query' }).then(([embedding]) => embedding);
    void embedded.catch(() => undefined);
    try {
      return await Promise.race([embedded, expired]);
    } finally {
      cancelDeadline();
    }
  };

  const retrieve = async (
    organizationId: string,
    question: string,
  ): Promise<ChunkMatch[] | undefined> => {
    try {
      const reserved = await reservePlatformCalls(
        db,
        'embedCalls',
        1,
        clock(),
        limits.platformDailyEmbedLimit,
      );
      if (!reserved) return undefined;
      const embedding = await embedQuery(question);
      if (embedding === undefined) return undefined;
      return await searchChunks(db, organizationId, embedding);
    } catch (error) {
      if (classifyFailure(error) === undefined) throw error;
      return undefined;
    }
  };

  const saveToCache = async (key: AnswerCacheKey, value: CachedAnswer): Promise<void> => {
    try {
      await storeCachedAnswer(db, key, value, clock());
    } catch (error) {
      logger.error(
        { organizationId: key.organizationId, errorName: errorNameOf(error) },
        'answer cache write failed',
      );
    }
  };

  const generate = async (
    messages: LlmMessage[],
    sources: ValidationSource[],
    state: RunState,
    onDelta: ((text: string) => void) | undefined,
  ): Promise<Generation> => {
    const call = await runModelCall(timers, async (signal) => {
      let text = '';
      const stream = llm.stream(messages, {
        maxOutputTokens: GENERATION.maxOutputTokens,
        temperature: GENERATION.temperature,
        signal,
        reserveAttempt,
        onModel: (model) => {
          state.model = model;
        },
      });
      for await (const part of stream) {
        text += part;
        onDelta?.(part);
      }
      return text;
    });
    if (!call.ok) return { kind: 'unavailable' };
    state.usage = addUsage(state.usage, estimateUsage(messages, call.value));
    const validation = validateAnswer(call.value, sources);
    return validation.kind === 'answer'
      ? { kind: 'answered', text: validation.text, citations: validation.citations }
      : { kind: 'fallback' };
  };

  const generateWithQuota = async (
    organizationId: string,
    reservedAt: Date,
    run: () => Promise<Generation>,
  ): Promise<Generation> => {
    let generation: Generation;
    try {
      generation = await run();
    } catch (error) {
      try {
        await refundAiMessage(db, organizationId, reservedAt);
      } catch (refundError) {
        logger.error(
          { organizationId, errorName: errorNameOf(refundError) },
          'assistant quota refund failed',
        );
      }
      throw error;
    }
    if (generation.kind !== 'answered') await refundAiMessage(db, organizationId, reservedAt);
    return generation;
  };

  const answer = async (request: AnswerRequest): Promise<AnswerResult> => {
    const { organizationId, locale } = request;
    const startedAt = monotonic();
    const settings = await getAssistantSettings(db, organizationId);
    const fallbackText = settings.fallback[locale];
    const state: RunState = {
      standaloneQuestion: request.question,
      rewrite: 'none',
      chunks: [],
      model: null,
      usage: NO_USAGE,
      timings: { rewriteMs: 0, searchMs: 0, generationMs: 0 },
    };

    const finish = async (
      outcome: AnswerOutcome,
      text: string,
      citations: Citation[] = [],
    ): Promise<AnswerResult> => {
      if (state.usage.tokensIn + state.usage.tokensOut > 0) {
        await addTokens(db, organizationId, clock(), state.usage);
      }
      const result: AnswerResult = {
        outcome,
        answer: text,
        handoff: outcome !== 'answered' && outcome !== 'cached' && settings.handoffEnabled,
        standaloneQuestion: state.standaloneQuestion,
        chunks: state.chunks,
        citations,
        threshold: settings.similarityThreshold,
        timings: { ...state.timings, totalMs: Math.round(monotonic() - startedAt) },
        model: state.model,
        tokensIn: state.usage.tokensIn,
        tokensOut: state.usage.tokensOut,
      };
      logger.info(
        {
          organizationId,
          outcome,
          handoff: result.handoff,
          useCache: request.useCache,
          historyMessages: request.history.length,
          rewrite: state.rewrite,
          retrievedChunks: state.chunks.length,
          passedChunks: state.chunks.filter((chunk) => chunk.passedThreshold).length,
          citations: citations.length,
          model: state.model,
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          timings: result.timings,
        },
        'assistant answer',
      );
      return result;
    };

    if (settings.handoffEnabled && isHandoffRequest(request.question)) {
      return finish('handoff_requested', '');
    }
    if (!(await hasLlmCapacity(db, clock(), limits.platformDailyLlmLimit))) {
      return finish('ai_unavailable', fallbackText);
    }

    let quotaCheck: Promise<boolean> | undefined;
    const outOfQuota = async (): Promise<boolean> =>
      !(await (quotaCheck ??= hasAiMessageQuota(db, organizationId, clock())));

    if (request.history.length > 0) {
      if (await outOfQuota()) return finish('quota_exceeded', fallbackText);
      const rewritten = await timed(() =>
        resolveStandaloneQuestion(
          { llm, timers, reserveAttempt },
          { history: request.history, message: request.question, locale },
        ),
      );
      state.timings.rewriteMs = rewritten.ms;
      if (rewritten.value.status === 'unavailable') return finish('ai_unavailable', fallbackText);
      state.standaloneQuestion = rewritten.value.question;
      state.rewrite = rewritten.value.rewrite;
      state.usage = addUsage(state.usage, rewritten.value.usage);
    }

    let cacheKey: AnswerCacheKey | undefined;
    if (request.useCache) {
      cacheKey = {
        organizationId,
        questionHash: questionHashOf(locale, state.standaloneQuestion),
        kbVersion: await getKbVersion(db, organizationId),
      };
      const cached = await readCachedAnswer(db, cacheKey, clock());
      if (cached !== undefined) return finish('cached', cached.answer, cached.citations);
    }

    if (await outOfQuota()) return finish('quota_exceeded', fallbackText);
    const search = await timed(() => retrieve(organizationId, state.standaloneQuestion));
    state.timings.searchMs = search.ms;
    if (search.value === undefined) return finish('ai_unavailable', fallbackText);
    state.chunks = search.value.map((match) => ({
      ...match,
      passedThreshold: match.score >= settings.similarityThreshold,
    }));
    const passed = state.chunks.filter((chunk) => chunk.passedThreshold);
    if (passed.length === 0) return finish('no_match', fallbackText);

    const reservedAt = clock();
    if (!(await reserveAiMessage(db, organizationId, reservedAt))) {
      return finish('quota_exceeded', fallbackText);
    }

    const sources: ValidationSource[] = passed.map((chunk, index) => ({
      ordinal: index + 1,
      chunkId: chunk.chunkId,
      documentId: chunk.documentId,
      title: chunk.documentTitle,
      sourceUrl: chunk.sourceUrl,
      content: chunk.content,
      score: chunk.score,
    }));
    const messages = buildAnswerMessages({
      settings,
      locale,
      sources,
      history: request.history,
      question: state.standaloneQuestion,
    });
    const generated = await timed(() =>
      generateWithQuota(organizationId, reservedAt, () =>
        generate(messages, sources, state, request.onDelta),
      ),
    );
    state.timings.generationMs = generated.ms;

    if (generated.value.kind === 'unavailable') return finish('ai_unavailable', fallbackText);
    if (generated.value.kind === 'fallback') return finish('fallback', fallbackText);
    const { text, citations } = generated.value;
    if (cacheKey !== undefined) await saveToCache(cacheKey, { answer: text, citations });
    return finish('answered', text, citations);
  };

  return { answer };
};

export type AnswerEngine = ReturnType<typeof createAnswerEngine>;
