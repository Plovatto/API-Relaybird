import { collectText, resolveChatOptions } from './chat-stream.js';
import { LlmProviderError, LlmRateLimitError } from './errors.js';
import type { ChatOptions, LlmMessage, LlmProvider } from './types.js';

export const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';

const RATE_LIMIT_STATUS = 429;
const MS_PER_SECOND = 1000;
const DATA_PREFIX = 'data:';
const DONE_MARKER = '[DONE]';

export type GroqFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface GroqChatConfig {
  apiKey: string;
  model: string;
  fetch?: GroqFetch;
}

interface GroqStreamEvent {
  choices?: { delta?: { content?: string | null } }[];
}

const retryAfterMsOf = (response: Response): number | undefined => {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * MS_PER_SECOND) : undefined;
};

const toStatusError = (response: Response): LlmProviderError | LlmRateLimitError =>
  response.status === RATE_LIMIT_STATUS
    ? new LlmRateLimitError(retryAfterMsOf(response))
    : new LlmProviderError(response.status);

const textOf = (data: string): string => {
  let event: GroqStreamEvent;
  try {
    event = JSON.parse(data) as GroqStreamEvent;
  } catch {
    throw new LlmProviderError(undefined);
  }
  return event.choices?.[0]?.delta?.content ?? '';
};

const dataOf = (line: string): string | undefined => {
  const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line;
  return trimmed.startsWith(DATA_PREFIX) ? trimmed.slice(DATA_PREFIX.length).trim() : undefined;
};

async function* parseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      const rest = lines.pop() ?? '';
      if (done) {
        lines.push(rest);
      }
      buffer = done ? '' : rest;
      for (const line of lines) {
        const data = dataOf(line);
        if (data === DONE_MARKER) return;
        if (data !== undefined && data !== '') {
          const text = textOf(data);
          if (text !== '') yield text;
        }
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export class GroqProvider implements Pick<LlmProvider, 'complete' | 'stream'> {
  private readonly fetchImpl: GroqFetch;

  constructor(private readonly config: GroqChatConfig) {
    this.fetchImpl = config.fetch ?? ((input, init) => fetch(input, init));
  }

  complete(chatMessages: LlmMessage[], options?: ChatOptions): Promise<string> {
    return collectText(this.stream(chatMessages, options));
  }

  stream(chatMessages: LlmMessage[], options?: ChatOptions): AsyncIterable<string> {
    return this.streamChat(chatMessages, resolveChatOptions(options));
  }

  private async *streamChat(
    chatMessages: LlmMessage[],
    options: ChatOptions,
  ): AsyncGenerator<string> {
    try {
      const response = await this.fetchImpl(GROQ_CHAT_URL, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: this.config.model,
          messages: chatMessages,
          stream: true,
          max_tokens: options.maxOutputTokens,
          temperature: options.temperature,
        }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      if (!response.ok) {
        throw toStatusError(response);
      }
      if (response.body === null) {
        throw new LlmProviderError(undefined);
      }
      yield* parseEvents(response.body);
    } catch (error) {
      if (error instanceof LlmProviderError || error instanceof LlmRateLimitError) {
        throw error;
      }
      throw new LlmProviderError(undefined);
    }
  }
}
