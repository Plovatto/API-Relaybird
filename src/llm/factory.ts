import { GoogleGenAI } from '@google/genai';
import type { Env } from '../config/env.js';
import { FakeLlmProvider } from './fake-provider.js';
import { ChatChain } from './chat-chain.js';
import {
  GeminiProvider,
  type ChatContentClient,
  type EmbedContentClient,
} from './gemini-provider.js';
import type { LlmProvider } from './types.js';

export class LlmConfigError extends Error {
  override readonly name = 'LlmConfigError';
}

type LlmEnv = Pick<
  Env,
  'LLM_PROVIDER' | 'NODE_ENV' | 'GEMINI_API_KEY' | 'GEMINI_CHAT_MODELS' | 'GEMINI_EMBED_MODEL'
>;

type GeminiClient = EmbedContentClient & ChatContentClient;

const createGeminiClient = (env: LlmEnv): GeminiClient => {
  if (env.GEMINI_API_KEY === undefined) {
    throw new LlmConfigError('GEMINI_API_KEY is required when LLM_PROVIDER is gemini');
  }
  const { models } = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return {
    embedContent: (request) => models.embedContent(request),
    generateContentStream: (request) => models.generateContentStream(request),
  };
};

const createGeminiProvider = (env: LlmEnv, injected?: GeminiClient): LlmProvider => {
  if (env.GEMINI_EMBED_MODEL === undefined) {
    throw new LlmConfigError('GEMINI_EMBED_MODEL is required when LLM_PROVIDER is gemini');
  }
  if (env.GEMINI_CHAT_MODELS === undefined) {
    throw new LlmConfigError('GEMINI_CHAT_MODELS is required when LLM_PROVIDER is gemini');
  }
  const embedModel = env.GEMINI_EMBED_MODEL;
  const client = injected ?? createGeminiClient(env);
  const embedder = new GeminiProvider(client, embedModel);
  const chain = new ChatChain(
    env.GEMINI_CHAT_MODELS.map((model) => ({
      model,
      provider: new GeminiProvider(client, embedModel, { client, model }),
    })),
  );
  return {
    embed: (texts, options) => embedder.embed(texts, options),
    complete: (messages, options) => chain.complete(messages, options),
    stream: (messages, options) => chain.stream(messages, options),
  };
};

export const createLlmProvider = (env: LlmEnv, client?: GeminiClient): LlmProvider => {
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
