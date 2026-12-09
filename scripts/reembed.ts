import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import { EnvError, parseEnv, type Env } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { createDatabase, createPool, type Database } from '../src/database/client.js';
import { systemClock, type Clock } from '../src/lib/clock.js';
import { publishDocumentQueued } from '../src/modules/documents/document-status.js';
import { requeueDocumentIngestion } from '../src/modules/documents/ingestion-queue.js';
import { listIndexedDocuments } from '../src/modules/documents/ingestion.repository.js';
import { noopRealtimeHub, type RealtimeHub } from '../src/sockets/realtime-hub.js';

export interface ReembedDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  realtime?: RealtimeHub;
}

export interface ReembedResult {
  queued: number;
  skipped: number;
}

export const reembedDocuments = async ({
  db,
  clock,
  logger,
  realtime = noopRealtimeHub,
}: ReembedDeps): Promise<ReembedResult> => {
  const result: ReembedResult = { queued: 0, skipped: 0 };
  for (const { id, organizationId, status } of await listIndexedDocuments(db)) {
    const revision = await db.transaction((tx) =>
      requeueDocumentIngestion(tx, {
        organizationId,
        documentId: id,
        currentStatus: status,
        now: clock(),
        reembed: true,
      }),
    );
    if (revision === undefined) {
      result.skipped += 1;
      continue;
    }
    result.queued += 1;
    publishDocumentQueued(realtime, organizationId, id);
  }
  logger.info(result, 'documents queued for re-embedding');
  return result;
};

const run = async (): Promise<void> => {
  let env: Env;
  try {
    env = parseEnv(process.env);
  } catch (error) {
    if (error instanceof EnvError) {
      process.stderr.write(`Invalid environment configuration:\n${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
  const pool = createPool(env.DATABASE_URL);
  try {
    await reembedDocuments({
      db: createDatabase(pool),
      clock: systemClock,
      logger: createLogger({ level: env.LOG_LEVEL }),
    });
  } finally {
    await pool.end();
  }
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await run();
}
