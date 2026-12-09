import { describe, expect, it } from 'vitest';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { createLlmProvider, LlmConfigError } from '../../src/llm/factory.js';
import { GeminiProvider, type EmbedContentClient } from '../../src/llm/gemini-provider.js';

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
      GEMINI_EMBED_MODEL: 'gemini-embedding-001',
    });

    expect(provider).toBeInstanceOf(GeminiProvider);
  });

  it('RF-AI-13 factory uses the injected gemini client', async () => {
    const requests: string[] = [];
    const client: EmbedContentClient = {
      embedContent: (request) => {
        requests.push(request.model);
        return Promise.resolve({ embeddings: [{ values: Array(768).fill(1) as number[] }] });
      },
    };
    const provider = createLlmProvider(
      { LLM_PROVIDER: 'gemini', NODE_ENV: 'test', GEMINI_EMBED_MODEL: 'model-x' },
      client,
    );

    await provider.embed(['a']);

    expect(requests).toEqual(['model-x']);
  });

  it('RF-AI-13 factory requires the gemini key and embedding model', () => {
    expect(() =>
      createLlmProvider({
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'development',
        GEMINI_EMBED_MODEL: 'gemini-embedding-001',
      }),
    ).toThrow(LlmConfigError);
    expect(() =>
      createLlmProvider({
        LLM_PROVIDER: 'gemini',
        NODE_ENV: 'development',
        GEMINI_API_KEY: 'test-key',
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
