import { GoogleGenAI } from '@google/genai';
import type { Env } from '../config/env.js';
import { FakeLlmProvider } from './fake-provider.js';
import { GeminiProvider, type EmbedContentClient } from './gemini-provider.js';
import type { LlmProvider } from './types.js';

export class LlmConfigError extends Error {
  override readonly name = 'LlmConfigError';
}

type LlmEnv = Pick<Env, 'LLM_PROVIDER' | 'NODE_ENV' | 'GEMINI_API_KEY' | 'GEMINI_EMBED_MODEL'>;

const createGeminiProvider = (env: LlmEnv, client?: EmbedContentClient): GeminiProvider => {
  if (env.GEMINI_EMBED_MODEL === undefined) {
    throw new LlmConfigError('GEMINI_EMBED_MODEL is required when LLM_PROVIDER is gemini');
  }
  if (client !== undefined) {
    return new GeminiProvider(client, env.GEMINI_EMBED_MODEL);
  }
  if (env.GEMINI_API_KEY === undefined) {
    throw new LlmConfigError('GEMINI_API_KEY is required when LLM_PROVIDER is gemini');
  }
  const { models } = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return new GeminiProvider(
    { embedContent: (request) => models.embedContent(request) },
    env.GEMINI_EMBED_MODEL,
  );
};

export const createLlmProvider = (env: LlmEnv, client?: EmbedContentClient): LlmProvider => {
  if (env.LLM_PROVIDER === 'fake') {
    if (env.NODE_ENV === 'production') {
      throw new LlmConfigError('LLM_PROVIDER fake is not allowed when NODE_ENV is production');
    }
    return new FakeLlmProvider();
  }
  if (env.LLM_PROVIDER === 'gemini') {
    return createGeminiProvider(env, client);
  }
  throw new LlmConfigError(
    `LLM_PROVIDER ${env.LLM_PROVIDER} is not implemented until Phase 3; use fake for now`,
  );
};
