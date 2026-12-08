import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/app-error.js';
import { LlmProviderError, LlmRateLimitError } from '../../src/llm/errors.js';
import {
  GeminiProvider,
  type EmbedContentClient,
  type EmbedContentRequest,
} from '../../src/llm/gemini-provider.js';
import { EMBEDDING_DIMENSIONS } from '../../src/llm/types.js';

const MODEL = 'gemini-embedding-001';

const vectorOf = (value: number, length = EMBEDDING_DIMENSIONS): number[] =>
  Array.from({ length }, () => value);

const recordingClient = (vectorLength = EMBEDDING_DIMENSIONS) => {
  const requests: EmbedContentRequest[] = [];
  const client: EmbedContentClient = {
    embedContent: (request) => {
      requests.push(request);
      return Promise.resolve({
        embeddings: request.contents.map((_, index) => ({
          values: vectorOf(index + 1, vectorLength),
        })),
      });
    },
  };
  return { client, requests };
};

const failingClient = (error: unknown): EmbedContentClient => ({
  embedContent: () => Promise.reject(error instanceof Error ? error : new Error('failure')),
});

class SdkError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

describe('GeminiProvider.embed', () => {
  it('RF-DOC-06 the request carries the model, 768 dimensions and the document task type', async () => {
    const { client, requests } = recordingClient();

    await new GeminiProvider(client, MODEL).embed(['a', 'b']);

    expect(requests).toEqual([
      {
        model: MODEL,
        contents: ['a', 'b'],
        config: { taskType: 'RETRIEVAL_DOCUMENT', outputDimensionality: 768 },
      },
    ]);
  });

  it('RF-AI-13 the query purpose uses the query task type', async () => {
    const { client, requests } = recordingClient();

    await new GeminiProvider(client, MODEL).embed(['a'], { purpose: 'query' });

    expect(requests[0]?.config.taskType).toBe('RETRIEVAL_QUERY');
  });

  it('RF-DOC-06 120 texts go in batches of 50, 50 and 20 in order', async () => {
    const { client, requests } = recordingClient();
    const texts = Array.from({ length: 120 }, (_, index) => `text ${String(index)}`);

    const vectors = await new GeminiProvider(client, MODEL).embed(texts);

    expect(requests.map((request) => request.contents.length)).toEqual([50, 50, 20]);
    expect(requests.flatMap((request) => request.contents)).toEqual(texts);
    expect(vectors).toHaveLength(120);
  });

  it('RF-DOC-06 returned vectors are L2-normalized', async () => {
    const { client } = recordingClient();

    const [vector] = await new GeminiProvider(client, MODEL).embed(['a']);

    const norm = Math.sqrt((vector ?? []).reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 10);
  });

  it('RF-DOC-06 a vector of another length raises', async () => {
    const { client } = recordingClient(767);

    await expect(new GeminiProvider(client, MODEL).embed(['a'])).rejects.toBeInstanceOf(
      LlmProviderError,
    );
  });

  it('RF-DOC-06 a response with a different vector count raises', async () => {
    const client: EmbedContentClient = {
      embedContent: () => Promise.resolve({ embeddings: [{ values: vectorOf(1) }] }),
    };

    await expect(new GeminiProvider(client, MODEL).embed(['a', 'b'])).rejects.toBeInstanceOf(
      LlmProviderError,
    );
  });

  it('RF-DOC-08 SDK 429 maps to LlmRateLimitError with the retry delay', async () => {
    const error = new SdkError(
      429,
      '{"error":{"code":429,"details":[{"retryDelay":"7s"}],"status":"RESOURCE_EXHAUSTED"}}',
    );

    const failure = await new GeminiProvider(failingClient(error), MODEL)
      .embed(['a'])
      .catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(LlmRateLimitError);
    expect(failure).toMatchObject({ retryAfterMs: 7000 });
  });

  it('RF-DOC-08 SDK 429 without a delay leaves retryAfterMs undefined', async () => {
    const failure = await new GeminiProvider(failingClient(new SdkError(429, 'quota')), MODEL)
      .embed(['a'])
      .catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(LlmRateLimitError);
    expect(failure).toMatchObject({ retryAfterMs: undefined });
  });

  it('SEG-11 other SDK errors keep only the status, never the key or the text', async () => {
    const error = new SdkError(500, 'key=AIza-secret text=private document');

    const failure = await new GeminiProvider(failingClient(error), MODEL)
      .embed(['private document'])
      .catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(LlmProviderError);
    expect(failure).toMatchObject({ status: 500 });
    expect((failure as Error).message).toBe('The LLM provider request failed with status 500');
  });
});

describe('GeminiProvider chat', () => {
  it('RF-AI-13 complete answers AI_UNAVAILABLE', async () => {
    const { client } = recordingClient();
    const provider = new GeminiProvider(client, MODEL);

    const failure = await provider.complete().catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
  });

  it('RF-AI-13 stream answers AI_UNAVAILABLE', () => {
    const { client } = recordingClient();

    expect(() => new GeminiProvider(client, MODEL).stream()).toThrow(
      expect.objectContaining({ status: 503, code: 'AI_UNAVAILABLE' }) as Error,
    );
  });
});
