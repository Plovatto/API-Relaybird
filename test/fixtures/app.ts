import type { Express } from 'express';
import { createApp, type AppDeps } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { validEnvSource } from './env.js';

export const buildTestApp = (overrides: Partial<Omit<AppDeps, 'env'>> = {}): Express =>
  createApp({
    env: parseEnv(validEnvSource()),
    logger: createLogger({ level: 'silent' }),
    llm: new FakeLlmProvider(),
    ...overrides,
  });

export const webOrigin = validEnvSource().WEB_ORIGIN as string;
