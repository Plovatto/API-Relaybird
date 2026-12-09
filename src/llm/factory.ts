import { GoogleGenAI } from '@google/genai';
import type { Env } from '../config/env.js';
import { FakeLlmProvider } from './fake-provider.js';
import { ChatChain } from './chat-chain.js';
import { GroqProvider, type GroqFetch } from './groq-provider.js';
import {
  GeminiProvider,
  type ChatContentClient,
  type EmbedContentClient,
} from './gemini-provider.js';
import type { ChatCandidate } from './chat-chain.js';
import type { LlmProvider } from './types.js';

export class LlmConfigError extends Error {
  override readonly name = 'LlmConfigError';
}

type LlmEnv = Pick<
  Env,
  | 'LLM_PROVIDER'
  | 'NODE_ENV'
  | 'GEMINI_API_KEY'
  | 'GEMINI_CHAT_MODELS'
  | 'GEMINI_EMBED_MODEL'
  | 'GROQ_API_KEY'
  | 'GROQ_MODELS'
>;

type GeminiClient = EmbedContentClient & ChatContentClient;

const createGeminiClient = (env: LlmEnv): GeminiClient => {
  if (env.GEMINI_API_KEY === undefined) {
    throw new LlmConfigError(`GEMINI_API_KEY is required when LLM_PROVIDER is ${env.LLM_PROVIDER}`);
  }
  const { models } = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return {
    embedContent: (request) => models.embedContent(request),
    generateContentStream: (request) => models.generateContentStream(request),
  };
};

const geminiCandidates = (env: LlmEnv, client: GeminiClient, embedModel: string): ChatCandidate[] =>
  (env.GEMINI_CHAT_MODELS ?? []).map((model) => ({
    model,
    provider: new GeminiProvider(client, embedModel, { client, model }),
  }));

const groqCandidates = (env: LlmEnv, fetchImpl?: GroqFetch): ChatCandidate[] => {
  const { GROQ_API_KEY: apiKey } = env;
  if (apiKey === undefined) return [];
  return (env.GROQ_MODELS ?? []).map((model) => ({
    model,
    provider: new GroqProvider({
      apiKey,
      model,
      ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
    }),
  }));
};

const requireConfig = (env: LlmEnv): void => {
  if (env.LLM_PROVIDER === 'gemini' && env.GEMINI_CHAT_MODELS === undefined) {
    throw new LlmConfigError('GEMINI_CHAT_MODELS is required when LLM_PROVIDER is gemini');
  }
  if (env.LLM_PROVIDER === 'groq' && env.GROQ_API_KEY === undefined) {
    throw new LlmConfigError('GROQ_API_KEY is required when LLM_PROVIDER is groq');
  }
  if (env.LLM_PROVIDER === 'groq' && env.GROQ_MODELS === undefined) {
    throw new LlmConfigError('GROQ_MODELS is required when LLM_PROVIDER is groq');
  }
};

const createRealProvider = (
  env: LlmEnv,
  injected?: GeminiClient,
  groqFetch?: GroqFetch,
): LlmProvider => {
  if (env.GEMINI_EMBED_MODEL === undefined) {
    throw new LlmConfigError(
      `GEMINI_EMBED_MODEL is required when LLM_PROVIDER is ${env.LLM_PROVIDER}`,
    );
  }
  requireConfig(env);
  const embedModel = env.GEMINI_EMBED_MODEL;
  const client = injected ?? createGeminiClient(env);
  const embedder = new GeminiProvider(client, embedModel);
  const gemini = geminiCandidates(env, client, embedModel);
  const groq = groqCandidates(env, groqFetch);
  const chain = new ChatChain(
    env.LLM_PROVIDER === 'groq' ? [...groq, ...gemini] : [...gemini, ...groq],
  );
  return {
    embed: (texts, options) => embedder.embed(texts, options),
    complete: (messages, options) => chain.complete(messages, options),
    stream: (messages, options) => chain.stream(messages, options),
  };
};

export const createLlmProvider = (
  env: LlmEnv,
  client?: GeminiClient,
  groqFetch?: GroqFetch,
): LlmProvider => {
  if (env.LLM_PROVIDER === 'fake') {
    if (env.NODE_ENV === 'production') {
      throw new LlmConfigError('LLM_PROVIDER fake is not allowed when NODE_ENV is production');
    }
    return new FakeLlmProvider();
  }
  return createRealProvider(env, client, groqFetch);
};
