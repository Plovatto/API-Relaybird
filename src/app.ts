import express, { type Express } from 'express';
import type { Logger } from 'pino';
import { createHttpLogger } from './config/logger.js';
import type { Env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';

export interface AppDeps {
  env: Env;
  logger: Logger;
}

export const createApp = ({ logger }: AppDeps): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use(createHttpLogger(logger));
  app.use(express.json());
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};
