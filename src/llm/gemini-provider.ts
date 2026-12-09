import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';
import { EMBEDDING } from '../config/documents.js';
import { LlmProviderError, LlmRateLimitError } from './errors.js';
import { EMBEDDING_DIMENSIONS, type EmbedOptions, type LlmProvider } from './types.js';

const RATE_LIMIT_STATUS = 429;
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
  ) {}

  async embed(texts: string[], options: EmbedOptions = {}): Promise<number[][]> {
    const taskType = TASK_TYPES[options.purpose ?? 'document'];
    const vectors: number[][] = [];
    for (const batch of chunk(texts, EMBEDDING.batchSize)) {
      vectors.push(...(await this.embedBatch(batch, taskType)));
    }
    return vectors;
  }

  complete(): Promise<string> {
    return Promise.reject(new AppError(503, 'AI_UNAVAILABLE', messages.AI_UNAVAILABLE));
  }

  stream(): AsyncIterable<string> {
    throw new AppError(503, 'AI_UNAVAILABLE', messages.AI_UNAVAILABLE);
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
      const status = statusOf(error);
      if (status === RATE_LIMIT_STATUS) {
        throw new LlmRateLimitError(retryAfterMsOf(error));
      }
      throw new LlmProviderError(status);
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
