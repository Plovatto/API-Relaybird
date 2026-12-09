import { describe, expect, it } from 'vitest';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { createLlmProvider, LlmConfigError } from '../../src/llm/factory.js';
import { LlmProviderError } from '../../src/llm/errors.js';
import type {
  ChatContentClient,
  ChatContentRequest,
  EmbedContentClient,
} from '../../src/llm/gemini-provider.js';

const geminiClient = (options: { failingModels?: string[] } = {}) => {
  const embedModels: string[] = [];
  const chatRequests: ChatContentRequest[] = [];
  const client: EmbedContentClient & ChatContentClient = {
    embedContent: (request) => {
      embedModels.push(request.model);
      return Promise.resolve({ embeddings: [{ values: Array(768).fill(1) as number[] }] });
    },
    generateContentStream: (request) => {
      chatRequests.push(request);
      if (options.failingModels?.includes(request.model) === true) {
        return Promise.reject(Object.assign(new Error('unavailable'), { status: 503 }));
      }
      return Promise.resolve(
        (async function* () {
          await Promise.resolve();
          yield { text: `answer from ${request.model}` };
        })(),
      );
    },
  };
  return { client, embedModels, chatRequests };
};

describe('createLlmProvider', () => {
  it('RF-AI-13 factory returns the fake provider', () => {
    const provider = createLlmProvider({ LLM_PROVIDER: 'fake', NODE_ENV: 'test' });

    expect(provider).toBeInstanceOf(FakeLlmProvider);
  });

  it('RF-AI-13 factory rejects fake in production', () => {
    expect(() => createLlmProvider({ LLM_PROVIDER: 'fake', NODE_ENV: 'production' })).toThrow(
      LlmConfigError,
    );
  });

  it('RF-AI-13 factory builds the gemini provider without a network call', () => {
    const provider = createLlmProvider({
      LLM_PROVIDER: 'gemini',
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'test-key',
      GEMINI_CHAT_MODELS: ['chat-a', 'chat-b'],
      GEMINI_EMBED_MODEL: 'gemini-embedding-001',
    });

    expect(provider).not.toBeInstanceOf(FakeLlmProvider);
    expect(provider).toHaveProperty('embed');
    expect(provider).toHaveProperty('stream');
  });

  it('RF-AI-13 factory uses the injected gemini client for embeddings', async () => {
    const { client, embedModels } = geminiClient();
    const provider = createLlmProvider(
      {
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'test',
        GEMINI_CHAT_MODELS: ['chat-a'],
        GEMINI_EMBED_MODEL: 'model-x',
      },
      client,
    );

    await provider.embed(['a']);

    expect(embedModels).toEqual(['model-x']);
  });

  it('RF-AI-13 the gemini chat chain tries the models in the configured order', async () => {
    const { client, chatRequests } = geminiClient({ failingModels: ['chat-a'] });
    const provider = createLlmProvider(
      {
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'test',
        GEMINI_CHAT_MODELS: ['chat-a', 'chat-b'],
        GEMINI_EMBED_MODEL: 'model-x',
      },
      client,
    );

    const answer = await provider.complete([{ role: 'user', content: 'Hi' }]);

    expect(answer).toBe('answer from chat-b');
    expect(chatRequests.map((request) => request.model)).toEqual(['chat-a', 'chat-b']);
  });

  it('RF-AI-13 every gemini chat model failing raises LlmProviderError', async () => {
    const { client } = geminiClient({ failingModels: ['chat-a'] });
    const provider = createLlmProvider(
      {
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'test',
        GEMINI_CHAT_MODELS: ['chat-a'],
        GEMINI_EMBED_MODEL: 'model-x',
      },
      client,
    );

    await expect(provider.complete([{ role: 'user', content: 'Hi' }])).rejects.toBeInstanceOf(
      LlmProviderError,
    );
  });

  it('RF-AI-13 factory requires the gemini key and embedding model', () => {
    expect(() =>
      createLlmProvider({
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'development',
        GEMINI_CHAT_MODELS: ['chat-a'],
        GEMINI_EMBED_MODEL: 'gemini-embedding-001',
      }),
    ).toThrow(LlmConfigError);
    expect(() =>
      createLlmProvider({
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'development',
        GEMINI_API_KEY: 'test-key',
        GEMINI_CHAT_MODELS: ['chat-a'],
      }),
    ).toThrow(LlmConfigError);
    expect(() =>
      createLlmProvider({
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'development',
        GEMINI_API_KEY: 'test-key',
        GEMINI_EMBED_MODEL: 'gemini-embedding-001',
      }),
    ).toThrow(LlmConfigError);
  });

  it('RF-AI-13 factory rejects groq as not implemented', () => {
    expect(() => createLlmProvider({ LLM_PROVIDER: 'groq', NODE_ENV: 'development' })).toThrow(
      'LLM_PROVIDER groq is not implemented until Phase 3',
    );
  });

  it('RNF-14 tests use FakeLlmProvider: the fake provider embeds with purpose ignored', async () => {
    const provider = createLlmProvider({ LLM_PROVIDER: 'fake', NODE_ENV: 'test' });

    const [document] = await provider.embed(['same']);
    const [query] = await provider.embed(['same'], { purpose: 'query' });

    expect(query).toEqual(document);
  });
});
