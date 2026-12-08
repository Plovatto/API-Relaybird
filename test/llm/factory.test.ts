import { describe, expect, it } from 'vitest';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { createLlmProvider, LlmConfigError } from '../../src/llm/factory.js';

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

  it.each(['gemini', 'groq'] as const)('RF-AI-13 factory rejects %s as not implemented', (name) => {
    expect(() => createLlmProvider({ LLM_PROVIDER: name, NODE_ENV: 'development' })).toThrow(
      `LLM_PROVIDER ${name} is not implemented until Phase 3`,
    );
  });
});
