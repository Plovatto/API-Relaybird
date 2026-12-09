import { CHAT } from '../config/llm.js';
import { systemTimers, type Timers } from '../jobs/worker.js';
import { collectText, reserveModelAttempt, resolveChatOptions } from './chat-stream.js';
import { LlmProviderError, LlmRateLimitError } from './errors.js';
import type { ChatOptions, LlmMessage, LlmProvider } from './types.js';

const RATE_LIMIT_STATUS = 429;
const NOT_FOUND_STATUS = 404;
const SERVER_ERROR_STATUS = 500;

export interface ChatCandidate {
  model: string;
  provider: Pick<LlmProvider, 'stream'>;
}

export interface ChatChainConfig {
  timers?: Timers;
  firstTokenTimeoutMs?: number;
}

interface StartedStream {
  iterator: AsyncIterator<string, unknown>;
  first: IteratorResult<string, unknown>;
  dispose: () => void;
}

const isSkippable = (error: unknown): boolean =>
  error instanceof LlmRateLimitError ||
  (error instanceof LlmProviderError &&
    (error.status === undefined ||
      error.status === NOT_FOUND_STATUS ||
      error.status >= SERVER_ERROR_STATUS));

const toProviderFailure = (error: unknown): LlmProviderError => {
  if (error instanceof LlmProviderError) return error;
  return new LlmProviderError(error instanceof LlmRateLimitError ? RATE_LIMIT_STATUS : undefined);
};

export class ChatChain implements Pick<LlmProvider, 'complete' | 'stream'> {
  private readonly timers: Timers;
  private readonly firstTokenTimeoutMs: number;

  constructor(
    private readonly candidates: ChatCandidate[],
    config: ChatChainConfig = {},
  ) {
    this.timers = config.timers ?? systemTimers;
    this.firstTokenTimeoutMs = config.firstTokenTimeoutMs ?? CHAT.firstTokenTimeoutMs;
  }

  complete(messages: LlmMessage[], options?: ChatOptions): Promise<string> {
    return collectText(this.stream(messages, options));
  }

  async *stream(messages: LlmMessage[], options?: ChatOptions): AsyncGenerator<string> {
    const resolved = resolveChatOptions(options);
    let lastFailure = new LlmProviderError(undefined);
    for (const candidate of this.candidates) {
      resolved.signal?.throwIfAborted();
      await reserveModelAttempt(resolved);
      resolved.signal?.throwIfAborted();
      let started: StartedStream;
      try {
        started = await this.start(candidate, messages, resolved);
      } catch (error) {
        if (resolved.signal?.aborted === true || !isSkippable(error)) throw error;
        lastFailure = toProviderFailure(error);
        continue;
      }
      try {
        resolved.onModel?.(candidate.model);
        let step = started.first;
        while (step.done !== true) {
          yield step.value;
          step = await started.iterator.next();
        }
      } catch (error) {
        throw resolved.signal?.aborted === true ? error : toProviderFailure(error);
      } finally {
        started.dispose();
      }
      return;
    }
    throw lastFailure;
  }

  private async start(
    candidate: ChatCandidate,
    messages: LlmMessage[],
    options: ChatOptions,
  ): Promise<StartedStream> {
    const controller = new AbortController();
    const forwardAbort = () => {
      controller.abort();
    };
    options.signal?.addEventListener('abort', forwardAbort, { once: true });
    let cancelTimer: () => void = () => undefined;
    const dispose = () => {
      cancelTimer();
      options.signal?.removeEventListener('abort', forwardAbort);
      controller.abort();
    };
    try {
      const stream = candidate.provider.stream(messages, {
        maxOutputTokens: options.maxOutputTokens,
        temperature: options.temperature,
        signal: controller.signal,
      });
      const iterator = stream[Symbol.asyncIterator]();
      const timeout = new Promise<'timeout'>((resolve) => {
        cancelTimer = this.timers.set(() => {
          resolve('timeout');
        }, this.firstTokenTimeoutMs);
      });
      const next = iterator.next();
      next.catch(() => undefined);
      const first = await Promise.race([next, timeout]);
      cancelTimer();
      if (first === 'timeout') {
        void iterator.return?.().catch(() => undefined);
        throw new LlmProviderError(undefined);
      }
      if (first.done === true) {
        throw new LlmProviderError(undefined);
      }
      return { iterator, first, dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  }
}
