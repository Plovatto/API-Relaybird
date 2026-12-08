import type { Express } from 'express';
import { afterAll, beforeAll } from 'vitest';
import { createApp, type AppDeps } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { MemoryStorage } from '../../src/storage/index.js';
import { createFastPasswordHasher } from '../helpers/fast-password-hasher.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import { validEnvSource } from './env.js';

let shared: Awaited<ReturnType<typeof createTestDb>> | undefined;

beforeAll(async () => {
  shared = await createTestDb();
}, PGLITE_TIMEOUT_MS);

afterAll(async () => {
  await shared?.close();
  shared = undefined;
});

export const sharedDb = () => {
  if (!shared) {
    throw new Error('the shared test database is not ready');
  }
  return shared.db;
};

export const buildTestApp = (
  overrides: Partial<Omit<AppDeps, 'env'>> = {},
  envOverrides: Record<string, string> = {},
): Express =>
  createApp({
    env: parseEnv({ ...validEnvSource(), ...envOverrides }),
    logger: createLogger({ level: 'silent' }),
    db: sharedDb(),
    llm: new FakeLlmProvider(),
    storage: new MemoryStorage(),
    passwordHasher: createFastPasswordHasher(),
    ...overrides,
  });

export const webOrigin = validEnvSource().WEB_ORIGIN as string;
