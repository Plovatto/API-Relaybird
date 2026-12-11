import { createServer } from 'node:http';
import { createApp } from './app.js';
import { billingConfigured, EnvError, parseEnv, type Env } from './config/env.js';
import { createLogger } from './config/logger.js';
import { RETENTION_LOCK_NAME } from './config/retention.js';
import { createDatabase, createPool } from './database/client.js';
import { runMigrations } from './database/migrate.js';
import { Worker } from './jobs/index.js';
import { registerJobHandlers } from './jobs/register-handlers.js';
import { systemClock } from './lib/clock.js';
import { createPasswordHasher } from './lib/password.js';
import { systemTimers } from './lib/timers.js';
import { safeFetchPage } from './lib/safe-fetch.js';
import { createLlmProvider, LlmConfigError } from './llm/factory.js';
import type { LlmProvider } from './llm/types.js';
import { createStripeGateway } from './modules/billing/index.js';
import {
  createInactivityPort,
  createInactivitySweeper,
  createStaffConversationAccess,
  createVisitorMessagingPort,
} from './modules/conversations/index.js';
import { createSessionService } from './modules/auth/session.service.js';
import { createWorkerExtractor } from './modules/documents/extraction/worker-extractor.js';
import { createOrganizationsService } from './modules/organizations/organizations.service.js';
import { createRetentionSummaryStore } from './modules/metrics/index.js';
import { createPresenceService } from './modules/presence/index.js';
import { createAdvisoryLock, ensureRetentionJob } from './modules/retention/index.js';
import { createVisitorSocketAccess } from './modules/widget/index.js';
import {
  createLateBoundRealtimeHub,
  createRealtimeServer,
  createStaffSocketPort,
} from './sockets/index.js';
import { createStorage } from './storage/index.js';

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
const visitorMessaging = createVisitorMessagingPort(systemClock);
const staffSockets = createStaffSocketPort(systemClock);
const inactivity = createInactivityPort();
const presence = createPresenceService({
  db,
  clock: systemClock,
  realtime: realtimeHub,
  logger,
});
staffSockets.bind(presence.socketHandlers);
const stripe = billingConfigured(env) ? createStripeGateway(env) : undefined;

const retentionSummary = createRetentionSummaryStore();

const app = createApp({
  env,
  logger,
  db,
  llm,
  storage,
  passwordHasher: createPasswordHasher(),
  realtime: realtimeHub,
  presence,
  visitorMessaging,
  inactivity,
  staffSockets,
  retentionSummary,
  ...(stripe === undefined ? {} : { stripe }),
});

const httpServer = createServer(app);

const realtime = createRealtimeServer(httpServer, {
  env,
  logger,
  sessions: createSessionService({ db, clock: systemClock }),
  resolveMembership: createOrganizationsService({ db }).resolveMembership,
  visitors: {
    ...createVisitorSocketAccess(db),
    handleMessage: visitorMessaging.handleMessage,
    messageLimiter: visitorMessaging.messageLimiter,
  },
  staff: { port: staffSockets, ...createStaffConversationAccess(db) },
});

realtimeHub.bind({ ...realtime.hub, countOnlineMembers: presence.countOnlineMembers });

const sweeper = createInactivitySweeper({
  db,
  clock: systemClock,
  timers: systemTimers,
  realtime: realtimeHub,
  logger,
});
inactivity.bind(sweeper.poke);

const registry = registerJobHandlers({
  db,
  storage,
  llm,
  extractor: createWorkerExtractor(),
  fetchPage: safeFetchPage,
  realtime: realtimeHub,
  clock: systemClock,
  logger,
  embedDailyLimit: env.PLATFORM_DAILY_EMBED_LIMIT,
  webhookDelivery: {
    encryptionKey: env.ENCRYPTION_KEY,
    allowLoopback: env.WEBHOOK_ALLOW_LOOPBACK,
  },
  ...(stripe === undefined ? {} : { stripe }),
  retention: {
    mode: env.RETENTION_MODE,
    lock: createAdvisoryLock(pool, RETENTION_LOCK_NAME),
    summary: retentionSummary,
  },
});

if (env.RETENTION_MODE !== 'off') {
  try {
    await ensureRetentionJob(db, systemClock);
  } catch (error) {
    logger.error(
      { errorName: error instanceof Error ? error.name : 'UnknownError' },
      'retention job could not be scheduled',
    );
  }
}

const worker = new Worker({ db, registry, logger });

const server = httpServer.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'server listening');
  worker.start();
  sweeper.start();
});

let shuttingDown = false;

const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, 'shutdown started');
  await worker.stop();
  await sweeper.stop();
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
