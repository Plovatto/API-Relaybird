import { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { ObjectStorage } from '../../storage/index.js';
import { checkHealth } from './health.service.js';

export const createHealthRouter = (db: Database, storage: ObjectStorage): Router => {
  const router = Router();
  router.get('/health', async (_req, res) => {
    const health = await checkHealth(db, storage);
    res.status(health.checks.database === 'up' ? 200 : 503).json(health);
  });
  return router;
};
