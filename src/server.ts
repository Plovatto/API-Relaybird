import { createServer } from 'node:http';
import { createApp } from './app.js';
import { DOCUMENT_INGEST_JOB } from './config/documents.js';
import { EnvError, parseEnv, type Env } from './config/env.js';
import { createLogger } from './config/logger.js';
import { createDatabase, createPool } from './database/client.js';
import { runMigrations } from './database/migrate.js';
import { HandlerRegistry, Worker } from './jobs/index.js';
import { systemClock } from './lib/clock.js';
import { createPasswordHasher } from './lib/password.js';
import { safeFetchPage } from './lib/safe-fetch.js';
import { createLlmProvider, LlmConfigError } from './llm/factory.js';
import type { LlmProvider } from './llm/types.js';
import { createSessionService } from './modules/auth/session.service.js';
import {
  createDocumentIngestionHandler,
  DOCUMENT_INGEST_HANDLER_OPTIONS,
} from './modules/documents/index.js';
import { createWorkerExtractor } from './modules/documents/extraction/worker-extractor.js';
import {
  createOrganizationPurgeHandler,
  ORGANIZATION_PURGE_JOB,
} from './modules/organizations/index.js';
import { createOrganizationsService } from './modules/organizations/organizations.service.js';
import { createLateBoundRealtimeHub, createRealtimeServer } from './sockets/index.js';
import { createStorage, createStorageDeleteHandler, STORAGE_DELETE_JOB } from './storage/index.js';

const loadEnv = (): Env => {
  try {
    return parseEnv(process.env);
  } catch (error) {
    if (error instanceof EnvError) {
      process.stderr.write(`Invalid environment configuration:\n${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
};

const loadLlm = (env: Env): LlmProvider => {
  try {
    return createLlmProvider(env);
  } catch (error) {
    if (error instanceof LlmConfigError) {
      process.stderr.write(`Invalid LLM configuration:\n${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
};

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });
const llm = loadLlm(env);
const pool = createPool(env.DATABASE_URL);
const db = createDatabase(pool);

try {
  await runMigrations(db);
} catch (error) {
  logger.fatal(
    { errorName: error instanceof Error ? error.name : 'UnknownError' },
    'database migration failed',
  );
  await pool.end();
  process.exit(1);
}

const storage = createStorage(env);
const realtimeHub = createLateBoundRealtimeHub();

const app = createApp({
  env,
  logger,
  db,
  llm,
  storage,
  passwordHasher: createPasswordHasher(),
  realtime: realtimeHub,
});

const httpServer = createServer(app);

const realtime = createRealtimeServer(httpServer, {
  env,
  logger,
  sessions: createSessionService({ db, clock: systemClock }),
  resolveMembership: createOrganizationsService({ db }).resolveMembership,
});

realtimeHub.bind(realtime.hub);

const registry = new HandlerRegistry()
  .register(ORGANIZATION_PURGE_JOB, createOrganizationPurgeHandler(db, storage))
  .register(STORAGE_DELETE_JOB, createStorageDeleteHandler(storage))
  .register(
    DOCUMENT_INGEST_JOB.type,
    createDocumentIngestionHandler({
      db,
      storage,
      llm,
      extractor: createWorkerExtractor(),
      fetchPage: safeFetchPage,
      realtime: realtimeHub,
      clock: systemClock,
      logger,
      embedDailyLimit: env.PLATFORM_DAILY_EMBED_LIMIT,
    }),
    DOCUMENT_INGEST_HANDLER_OPTIONS,
  );

const worker = new Worker({ db, registry, logger });

const server = httpServer.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'server listening');
  worker.start();
});

let shuttingDown = false;

const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, 'shutdown started');
  await worker.stop();
  const closing = realtime.close();
  server.closeIdleConnections();
  await closing;
  await pool.end();
  logger.info('shutdown finished');
  process.exit(0);
};

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}
