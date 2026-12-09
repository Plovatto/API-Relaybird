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

const baseEnv = (provider: 'gemini' | 'groq') => ({
  LLM_PROVIDER: provider,
  NODE_ENV: 'test' as const,
  GEMINI_EMBED_MODEL: 'model-x',
});

const groqFetch = (options: { failingModels?: string[] } = {}) => {
  const models: string[] = [];
  const fetchImpl = (_url: string, init: RequestInit): Promise<Response> => {
    const { model } = JSON.parse(init.body as string) as { model: string };
    models.push(model);
    if (options.failingModels?.includes(model) === true) {
      return Promise.resolve(new Response('unavailable', { status: 503 }));
    }
    const payload = JSON.stringify({ choices: [{ delta: { content: `answer from ${model}` } }] });
    return Promise.resolve(new Response(`data: ${payload}\n\ndata: [DONE]\n\n`, { status: 200 }));
  };
  return { fetchImpl, models };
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

  it('RF-AI-13 with LLM_PROVIDER gemini and a Groq key the chain ends with the Groq models', async () => {
    const { client, chatRequests } = geminiClient({ failingModels: ['chat-a'] });
    const groq = groqFetch();
    const provider = createLlmProvider(
      {
        ...baseEnv('gemini'),
        GEMINI_CHAT_MODELS: ['chat-a'],
        GROQ_API_KEY: 'groq-key',
        GROQ_MODELS: ['groq-a'],
      },
      client,
      groq.fetchImpl,
    );

    const answer = await provider.complete([{ role: 'user', content: 'Hi' }]);

    expect(answer).toBe('answer from groq-a');
    expect(chatRequests.map((request) => request.model)).toEqual(['chat-a']);
    expect(groq.models).toEqual(['groq-a']);
  });

  it('RF-AI-13 with LLM_PROVIDER groq the Groq models come first and Gemini follows', async () => {
    const { client, chatRequests } = geminiClient();
    const groq = groqFetch({ failingModels: ['groq-a', 'groq-b'] });
    const provider = createLlmProvider(
      {
        ...baseEnv('groq'),
        GEMINI_CHAT_MODELS: ['chat-a'],
        GROQ_API_KEY: 'groq-key',
        GROQ_MODELS: ['groq-a', 'groq-b'],
      },
      client,
      groq.fetchImpl,
    );

    const answer = await provider.complete([{ role: 'user', content: 'Hi' }]);

    expect(groq.models).toEqual(['groq-a', 'groq-b']);
    expect(answer).toBe('answer from chat-a');
    expect(chatRequests.map((request) => request.model)).toEqual(['chat-a']);
  });

  it('RF-AI-13 with LLM_PROVIDER groq the first Groq model answers', async () => {
    const { client, chatRequests } = geminiClient();
    const groq = groqFetch();
    const provider = createLlmProvider(
      { ...baseEnv('groq'), GROQ_API_KEY: 'groq-key', GROQ_MODELS: ['groq-a', 'groq-b'] },
      client,
      groq.fetchImpl,
    );

    const answer = await provider.complete([{ role: 'user', content: 'Hi' }]);

    expect(answer).toBe('answer from groq-a');
    expect(groq.models).toEqual(['groq-a']);
    expect(chatRequests).toEqual([]);
  });

  it('RF-AI-13 without GROQ_API_KEY the chain has only Gemini models', async () => {
    const { client, chatRequests } = geminiClient({ failingModels: ['chat-a'] });
    const groq = groqFetch();
    const provider = createLlmProvider(
      { ...baseEnv('gemini'), GEMINI_CHAT_MODELS: ['chat-a'], GROQ_MODELS: ['groq-a'] },
      client,
      groq.fetchImpl,
    );

    await expect(provider.complete([{ role: 'user', content: 'Hi' }])).rejects.toBeInstanceOf(
      LlmProviderError,
    );
    expect(chatRequests.map((request) => request.model)).toEqual(['chat-a']);
    expect(groq.models).toEqual([]);
  });

  it('RF-AI-13 factory requires the Groq key and models when LLM_PROVIDER is groq', () => {
    expect(() =>
      createLlmProvider({ ...baseEnv('groq'), GROQ_MODELS: ['groq-a'] }, geminiClient().client),
    ).toThrow(LlmConfigError);
    expect(() =>
      createLlmProvider({ ...baseEnv('groq'), GROQ_API_KEY: 'groq-key' }, geminiClient().client),
    ).toThrow(LlmConfigError);
  });

  it('RF-AI-13 factory still requires the Gemini embedding model when LLM_PROVIDER is groq', () => {
    expect(() =>
      createLlmProvider({
        LLM_PROVIDER: 'groq',
        NODE_ENV: 'development',
        GEMINI_API_KEY: 'test-key',
        GROQ_API_KEY: 'groq-key',
        GROQ_MODELS: ['groq-a'],
      }),
    ).toThrow(LlmConfigError);
  });

  it('RNF-14 tests use FakeLlmProvider: the fake provider embeds with purpose ignored', async () => {
    const provider = createLlmProvider({ LLM_PROVIDER: 'fake', NODE_ENV: 'test' });

    const [document] = await provider.embed(['same']);
    const [query] = await provider.embed(['same'], { purpose: 'query' });

    expect(query).toEqual(document);
  });
});
