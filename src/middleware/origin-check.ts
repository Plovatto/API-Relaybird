import type { RequestHandler } from 'express';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export const originCheck =
  (webOrigin: string): RequestHandler =>
  (req, _res, next) => {
    if (safeMethods.has(req.method) || req.get('origin') === webOrigin) {
      next();
      return;
    }
    next(new AppError(403, 'ORIGIN_NOT_ALLOWED', messages.ORIGIN_NOT_ALLOWED));
  };
