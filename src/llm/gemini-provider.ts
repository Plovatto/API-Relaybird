import { ThinkingLevel } from '@google/genai';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';
import { EMBEDDING } from '../config/documents.js';
import { collectText, resolveChatOptions } from './chat-stream.js';
import { LlmProviderError, LlmRateLimitError } from './errors.js';
import {
  EMBEDDING_DIMENSIONS,
  type ChatOptions,
  type EmbedOptions,
  type LlmMessage,
  type LlmProvider,
} from './types.js';

const RATE_LIMIT_STATUS = 429;
const BUDGET_MODEL_PREFIX = 'gemini-2.';
const MS_PER_SECOND = 1000;

export interface EmbedContentRequest {
  model: string;
  contents: string[];
  config: { taskType: string; outputDimensionality: number };
}

export interface EmbedContentResult {
  embeddings?: { values?: number[] }[];
}

export interface EmbedContentClient {
  embedContent(request: EmbedContentRequest): Promise<EmbedContentResult>;
}

export type ThinkingConfig = { thinkingBudget: number } | { thinkingLevel: ThinkingLevel };

export const thinkingConfigFor = (model: string): ThinkingConfig =>
  model.startsWith(BUDGET_MODEL_PREFIX)
    ? { thinkingBudget: 0 }
    : { thinkingLevel: ThinkingLevel.MINIMAL };

export interface ChatContentRequest {
  model: string;
  contents: { role: 'user' | 'model'; parts: { text: string }[] }[];
  config: {
    systemInstruction?: string;
    temperature: number;
    maxOutputTokens: number;
    thinkingConfig: ThinkingConfig;
    abortSignal?: AbortSignal;
  };
}

export interface ChatContentChunk {
  text?: string | undefined;
}

export interface ChatContentClient {
  generateContentStream(request: ChatContentRequest): Promise<AsyncIterable<ChatContentChunk>>;
}

export interface GeminiChatConfig {
  client: ChatContentClient;
  model: string;
}

const TASK_TYPES = {
  document: 'RETRIEVAL_DOCUMENT',
  query: 'RETRIEVAL_QUERY',
} as const;

const statusOf = (error: unknown): number | undefined => {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    return typeof error.status === 'number' ? error.status : undefined;
  }
  return undefined;
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : '';

const retryDelayPattern = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/;

const retryAfterMsOf = (error: unknown): number | undefined => {
  const seconds = retryDelayPattern.exec(messageOf(error))?.[1];
  return seconds === undefined ? undefined : Math.ceil(Number(seconds) * MS_PER_SECOND);
};

const chatUnavailable = (): AppError =>
  new AppError(503, 'AI_UNAVAILABLE', messages.AI_UNAVAILABLE);

const toProviderError = (error: unknown): LlmProviderError | LlmRateLimitError => {
  const status = statusOf(error);
  return status === RATE_LIMIT_STATUS
    ? new LlmRateLimitError(retryAfterMsOf(error))
    : new LlmProviderError(status);
};

const toChatRequest = (
  model: string,
  chatMessages: LlmMessage[],
  options: ChatOptions,
): ChatContentRequest => {
  const system = chatMessages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n');
  return {
    model,
    contents: chatMessages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      })),
    config: {
      ...(system === '' ? {} : { systemInstruction: system }),
      temperature: options.temperature,
      maxOutputTokens: options.maxOutputTokens,
      thinkingConfig: thinkingConfigFor(model),
      ...(options.signal === undefined ? {} : { abortSignal: options.signal }),
    },
  };
};

const normalize = (values: number[]): number[] => {
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? values : values.map((value) => value / norm);
};

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

export class GeminiProvider implements LlmProvider {
  constructor(
    private readonly client: EmbedContentClient,
    private readonly embedModel: string,
    private readonly chat?: GeminiChatConfig,
  ) {}

  async embed(texts: string[], options: EmbedOptions = {}): Promise<number[][]> {
    const taskType = TASK_TYPES[options.purpose ?? 'document'];
    const vectors: number[][] = [];
    for (const batch of chunk(texts, EMBEDDING.batchSize)) {
      vectors.push(...(await this.embedBatch(batch, taskType)));
    }
    return vectors;
  }

  complete(chatMessages: LlmMessage[], options?: ChatOptions): Promise<string> {
    if (this.chat === undefined) {
      return Promise.reject(chatUnavailable());
    }
    return collectText(this.streamChat(this.chat, chatMessages, resolveChatOptions(options)));
  }

  stream(chatMessages: LlmMessage[], options?: ChatOptions): AsyncIterable<string> {
    if (this.chat === undefined) {
      throw chatUnavailable();
    }
    return this.streamChat(this.chat, chatMessages, resolveChatOptions(options));
  }

  private async *streamChat(
    chat: GeminiChatConfig,
    chatMessages: LlmMessage[],
    options: ChatOptions,
  ): AsyncGenerator<string> {
    try {
      const chunks = await chat.client.generateContentStream(
        toChatRequest(chat.model, chatMessages, options),
      );
      for await (const chunk of chunks) {
        if (chunk.text !== undefined && chunk.text !== '') {
          yield chunk.text;
        }
      }
    } catch (error) {
      throw toProviderError(error);
    }
  }

  private async embedBatch(batch: string[], taskType: string): Promise<number[][]> {
    let result: EmbedContentResult;
    try {
      result = await this.client.embedContent({
        model: this.embedModel,
        contents: batch,
        config: { taskType, outputDimensionality: EMBEDDING_DIMENSIONS },
      });
    } catch (error) {
      throw toProviderError(error);
    }
    const embeddings = result.embeddings ?? [];
    if (embeddings.length !== batch.length) {
      throw new LlmProviderError(undefined);
    }
    return embeddings.map((embedding) => {
      const values = embedding.values ?? [];
      if (values.length !== EMBEDDING_DIMENSIONS) {
        throw new LlmProviderError(undefined);
      }
      return normalize(values);
    });
  }
}
