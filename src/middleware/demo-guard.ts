import type { RequestHandler } from 'express';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';
import { getAuth } from './authenticate.js';

export const demoReadOnlyError = (): AppError =>
  new AppError(403, 'DEMO_READ_ONLY', messages.DEMO_READ_ONLY);

export const requireNotDemoUser: RequestHandler = (req, _res, next) => {
  next(getAuth(req).isDemo ? demoReadOnlyError() : undefined);
};
