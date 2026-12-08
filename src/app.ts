import express, { type Express } from 'express';
import type { Logger } from 'pino';
import { createHttpLogger } from './config/logger.js';
import { JSON_BODY_LIMIT } from './config/limits.js';
import type { Env } from './config/env.js';
import { corsPolicy } from './middleware/cors.js';
import { originCheck } from './middleware/origin-check.js';
import { securityHeaders } from './middleware/security-headers.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';

export interface AppDeps {
  env: Env;
  logger: Logger;
}

export const createApp = ({ env, logger }: AppDeps): Express => {
  const app = express();
  app.disable('x-powered-by');
  app.use(createHttpLogger(logger));
  app.use(securityHeaders());
  app.use(corsPolicy(env.WEB_ORIGIN));
  app.use(originCheck(env.WEB_ORIGIN));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};
