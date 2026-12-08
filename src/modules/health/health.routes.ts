import { Router } from 'express';
import type { Database } from '../../database/client.js';
import { checkHealth } from './health.service.js';

export const createHealthRouter = (db: Database): Router => {
  const router = Router();
  router.get('/health', async (_req, res) => {
    const health = await checkHealth(db);
    res.status(health.status === 'ok' ? 200 : 503).json(health);
  });
  return router;
};
