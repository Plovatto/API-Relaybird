import type { Express } from 'express';
import { afterAll, beforeAll } from 'vitest';
import type { AppDeps } from '../../src/app.js';
import { buildAppOn } from '../helpers/build-app.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

export { webOrigin } from '../helpers/build-app.js';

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
): Express => buildAppOn(sharedDb(), overrides, envOverrides);
