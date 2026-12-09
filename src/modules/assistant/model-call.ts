import { GENERATION } from '../../config/assistant.js';
import type { Timers } from '../../jobs/worker.js';
import { LlmCallBudgetError, LlmProviderError, LlmRateLimitError } from '../../llm/errors.js';
import type { LlmMessage } from '../../llm/types.js';
import { estimateTokens } from '../retrieval/chunking.js';
import type { TokenUsage } from './quota.js';

export type ModelFailure = 'timeout' | 'budget' | 'provider';

export type ModelCall<T> = { ok: true; value: T } | { ok: false; failure: ModelFailure };

export const NO_USAGE: TokenUsage = { tokensIn: 0, tokensOut: 0 };

export const addUsage = (left: TokenUsage, right: TokenUsage): TokenUsage => ({
  tokensIn: left.tokensIn + right.tokensIn,
  tokensOut: left.tokensOut + right.tokensOut,
});

export const estimateUsage = (messages: readonly LlmMessage[], output: string): TokenUsage => ({
  tokensIn: messages.reduce((sum, message) => sum + estimateTokens(message.content), 0),
  tokensOut: estimateTokens(output),
});

export const classifyFailure = (error: unknown): 'budget' | 'provider' | undefined => {
  if (error instanceof LlmCallBudgetError) return 'budget';
  if (error instanceof LlmProviderError || error instanceof LlmRateLimitError) return 'provider';
  return undefined;
};

export const runModelCall = async <T>(
  timers: Timers,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<ModelCall<T>> => {
  const controller = new AbortController();
  const cancelDeadline = timers.set(() => {
    controller.abort();
  }, GENERATION.totalTimeoutMs);
  try {
    return { ok: true, value: await run(controller.signal) };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, failure: 'timeout' };
    const failure = classifyFailure(error);
    if (failure === undefined) throw error;
    return { ok: false, failure };
  } finally {
    cancelDeadline();
  }
};
