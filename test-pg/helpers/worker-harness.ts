import { createLogger } from '../../src/config/logger.js';
import type { Database } from '../../src/database/client.js';
import type { HandlerRegistry } from '../../src/jobs/registry.js';
import { Worker, type WorkerOptions } from '../../src/jobs/worker.js';

export const buildWorker = (
  db: Database,
  registry: HandlerRegistry,
  overrides: Partial<WorkerOptions> = {},
) => new Worker({ db, registry, logger: createLogger({ level: 'silent' }), ...overrides });

export const drain = async (worker: Worker): Promise<void> => {
  let processed = true;
  while (processed) {
    processed = await worker.runOnce();
  }
};
