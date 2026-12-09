import { ThinkingLevel } from '@google/genai';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/app-error.js';
import { LlmProviderError, LlmRateLimitError } from '../../src/llm/errors.js';
import {
  GeminiProvider,
  type ChatContentClient,
  type ChatContentRequest,
  type EmbedContentClient,
  type EmbedContentRequest,
  thinkingConfigFor,
} from '../../src/llm/gemini-provider.js';
import { EMBEDDING_DIMENSIONS, type LlmMessage } from '../../src/llm/types.js';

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

const CHAT_MODEL = 'gemini-2.5-flash-lite';
const CHAT_OPTIONS = { maxOutputTokens: 400, temperature: 0.2 };

const MESSAGES: LlmMessage[] = [
  { role: 'system', content: 'Answer from the context.' },
  { role: 'user', content: 'What is the refund window?' },
  { role: 'assistant', content: 'Thirty days.' },
  { role: 'user', content: 'And for annual plans?' },
];

const streamingClient = (texts: (string | undefined)[]) => {
  const requests: ChatContentRequest[] = [];
  const client: ChatContentClient = {
    generateContentStream: (request) => {
      requests.push(request);
      return Promise.resolve(
        (async function* () {
          await Promise.resolve();
          for (const text of texts) {
            yield { text };
          }
        })(),
      );
    },
  };
  return { client, requests };
};

const chatProvider = (client: ChatContentClient): GeminiProvider =>
  new GeminiProvider(recordingClient().client, MODEL, { client, model: CHAT_MODEL });

const collect = async (stream: AsyncIterable<string>): Promise<string[]> => {
  const parts: string[] = [];
  for await (const part of stream) {
    parts.push(part);
  }
  return parts;
};

describe('GeminiProvider chat requests', () => {
  it('RF-AI-05 the request maps system, user and assistant roles and disables thinking', async () => {
    const { client, requests } = streamingClient(['ok']);

    await collect(chatProvider(client).stream(MESSAGES, CHAT_OPTIONS));

    expect(requests).toEqual([
      {
        model: CHAT_MODEL,
        contents: [
          { role: 'user', parts: [{ text: 'What is the refund window?' }] },
          { role: 'model', parts: [{ text: 'Thirty days.' }] },
          { role: 'user', parts: [{ text: 'And for annual plans?' }] },
        ],
        config: {
          systemInstruction: 'Answer from the context.',
          temperature: 0.2,
          maxOutputTokens: 400,
          thinkingConfig: { thinkingBudget: 0 },
        },
      },
    ]);
  });

  it.each([
    ['gemini-2.5-flash-lite', { thinkingBudget: 0 }],
    ['gemini-2.5-flash', { thinkingBudget: 0 }],
    ['gemini-3.5-flash-lite', { thinkingLevel: ThinkingLevel.MINIMAL }],
    ['gemini-3.5-flash', { thinkingLevel: ThinkingLevel.MINIMAL }],
  ])('RF-AI-05 %s sends the thinking config of its model family', (model, expected) => {
    expect(thinkingConfigFor(model)).toEqual(expected);
  });

  it('RF-AI-05 the request carries the thinking config of the configured model', async () => {
    const { client, requests } = streamingClient(['ok']);
    const provider = new GeminiProvider(recordingClient().client, MODEL, {
      client,
      model: 'gemini-3.5-flash-lite',
    });

    await collect(provider.stream(MESSAGES, CHAT_OPTIONS));

    expect(requests[0]?.config.thinkingConfig).toEqual({ thinkingLevel: ThinkingLevel.MINIMAL });
  });

  it('RF-AI-05 without a system message the request has no system instruction', async () => {
    const { client, requests } = streamingClient(['ok']);

    await collect(chatProvider(client).stream([{ role: 'user', content: 'Hi' }], CHAT_OPTIONS));

    expect(requests[0]?.config).not.toHaveProperty('systemInstruction');
  });

  it('RF-AI-05 the options set the temperature and the output token cap', async () => {
    const { client, requests } = streamingClient(['ok']);

    await collect(
      chatProvider(client).stream(MESSAGES, { maxOutputTokens: 100, temperature: 0.7 }),
    );

    expect(requests[0]?.config).toMatchObject({ temperature: 0.7, maxOutputTokens: 100 });
  });

  it('RF-AI-05 without options the request uses 0.2 and 400 tokens', async () => {
    const { client, requests } = streamingClient(['ok']);

    await collect(chatProvider(client).stream(MESSAGES));

    expect(requests[0]?.config).toMatchObject({ temperature: 0.2, maxOutputTokens: 400 });
  });

  it('RF-AI-06 the abort signal reaches the request', async () => {
    const { client, requests } = streamingClient(['ok']);
    const controller = new AbortController();

    await collect(
      chatProvider(client).stream(MESSAGES, { ...CHAT_OPTIONS, signal: controller.signal }),
    );

    expect(requests[0]?.config.abortSignal).toBe(controller.signal);
  });

  it('RF-AI-05 stream yields the text parts in order and skips empty ones', async () => {
    const { client } = streamingClient(['Thirty ', undefined, '', 'days.']);

    const parts = await collect(chatProvider(client).stream(MESSAGES, CHAT_OPTIONS));

    expect(parts).toEqual(['Thirty ', 'days.']);
  });

  it('RF-AI-05 complete joins the streamed parts', async () => {
    const { client } = streamingClient(['Thirty ', 'days.']);

    const answer = await chatProvider(client).complete(MESSAGES, CHAT_OPTIONS);

    expect(answer).toBe('Thirty days.');
  });

  it('RF-AI-13 an SDK 429 while streaming maps to LlmRateLimitError', async () => {
    const client: ChatContentClient = {
      generateContentStream: () => Promise.reject(new SdkError(429, 'quota')),
    };

    const failure = await collect(chatProvider(client).stream(MESSAGES, CHAT_OPTIONS)).catch(
      (caught: unknown) => caught,
    );

    expect(failure).toBeInstanceOf(LlmRateLimitError);
  });

  it('SEG-11 chat errors keep only the status, never the key or the prompt text', async () => {
    const client: ChatContentClient = {
      generateContentStream: () =>
        Promise.reject(new SdkError(503, 'key=AIza-secret prompt=What is the refund window?')),
    };

    const failure = await collect(chatProvider(client).stream(MESSAGES, CHAT_OPTIONS)).catch(
      (caught: unknown) => caught,
    );

    expect(failure).toBeInstanceOf(LlmProviderError);
    expect(failure).toMatchObject({ status: 503 });
    expect((failure as Error).message).toBe('The LLM provider request failed with status 503');
  });

  it('SEG-11 an error in the middle of the stream keeps only the status', async () => {
    const client: ChatContentClient = {
      generateContentStream: () =>
        Promise.resolve(
          (async function* () {
            await Promise.resolve();
            yield { text: 'partial' };
            throw new SdkError(500, 'prompt=private');
          })(),
        ),
    };
    const parts: string[] = [];

    const failure = await (async () => {
      for await (const part of chatProvider(client).stream(MESSAGES, CHAT_OPTIONS)) {
        parts.push(part);
      }
    })().catch((caught: unknown) => caught);

    expect(parts).toEqual(['partial']);
    expect(failure).toBeInstanceOf(LlmProviderError);
    expect(failure).toMatchObject({ status: 500 });
  });
});

describe('GeminiProvider without a chat model', () => {
  it('RF-AI-13 complete answers AI_UNAVAILABLE', async () => {
    const { client } = recordingClient();
    const provider = new GeminiProvider(client, MODEL);

    const failure = await provider.complete(MESSAGES).catch((caught: unknown) => caught);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
  });

  it('RF-AI-13 stream answers AI_UNAVAILABLE', () => {
    const { client } = recordingClient();

    expect(() => new GeminiProvider(client, MODEL).stream(MESSAGES)).toThrow(
      expect.objectContaining({ status: 503, code: 'AI_UNAVAILABLE' }) as Error,
    );
  });
});
