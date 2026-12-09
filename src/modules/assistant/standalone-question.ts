import { GENERATION, REWRITE } from '../../config/assistant.js';
import type { Timers } from '../../jobs/worker.js';
import type { Locale } from '../../lib/app-error.js';
import type { LlmProvider } from '../../llm/types.js';
import { estimateUsage, runModelCall } from './model-call.js';
import { buildRewriteMessages, type HistoryMessage } from './prompt.js';
import type { TokenUsage } from './quota.js';

export interface StandaloneQuestionDeps {
  llm: Pick<LlmProvider, 'complete'>;
  timers: Timers;
  reserveAttempt: () => Promise<boolean>;
}

export interface StandaloneQuestionInput {
  history: readonly HistoryMessage[];
  message: string;
  locale: Locale;
}

export type RewriteState = 'rewritten' | 'kept';

export type StandaloneQuestion =
  | { status: 'ready'; question: string; rewrite: RewriteState; usage: TokenUsage }
  | { status: 'unavailable' };

export const resolveStandaloneQuestion = async (
  deps: StandaloneQuestionDeps,
  input: StandaloneQuestionInput,
): Promise<StandaloneQuestion> => {
  const messages = buildRewriteMessages(input);
  const call = await runModelCall(deps.timers, (signal) =>
    deps.llm.complete(messages, {
      maxOutputTokens: REWRITE.maxOutputTokens,
      temperature: GENERATION.temperature,
      signal,
      reserveAttempt: deps.reserveAttempt,
    }),
  );
  if (!call.ok) return { status: 'unavailable' };
  const rewritten = call.value.trim();
  const usable = rewritten.length > 0 && rewritten.length <= REWRITE.maxLength;
  return {
    status: 'ready',
    question: usable ? rewritten : input.message,
    rewrite: usable ? 'rewritten' : 'kept',
    usage: estimateUsage(messages, call.value),
  };
};
