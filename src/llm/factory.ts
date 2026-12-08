import type { Env } from '../config/env.js';
import { FakeLlmProvider } from './fake-provider.js';
import type { LlmProvider } from './types.js';

export class LlmConfigError extends Error {
  override readonly name = 'LlmConfigError';
}

export const createLlmProvider = (env: Pick<Env, 'LLM_PROVIDER' | 'NODE_ENV'>): LlmProvider => {
  if (env.LLM_PROVIDER === 'fake') {
    if (env.NODE_ENV === 'production') {
      throw new LlmConfigError('LLM_PROVIDER fake is not allowed when NODE_ENV is production');
    }
    return new FakeLlmProvider();
  }
  throw new LlmConfigError(
    `LLM_PROVIDER ${env.LLM_PROVIDER} is not implemented until Phase 3; use fake for now`,
  );
};
