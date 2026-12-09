import type { Express } from 'express';
import { createApp, type AppDeps } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import type { Database } from '../../src/database/client.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { MemoryStorage } from '../../src/storage/index.js';
import { validEnvSource } from '../fixtures/env.js';
import { createFastPasswordHasher } from './fast-password-hasher.js';

export const webOrigin = validEnvSource().WEB_ORIGIN as string;

export const buildAppOn = (
  db: Database,
  overrides: Partial<Omit<AppDeps, 'env'>> = {},
  envOverrides: Record<string, string> = {},
): Express =>
  createApp({
    env: parseEnv({ ...validEnvSource(), ...envOverrides }),
    logger: createLogger({ level: 'silent' }),
    db,
    llm: new FakeLlmProvider(),
    storage: new MemoryStorage(),
    passwordHasher: createFastPasswordHasher(),
    ...overrides,
  });
