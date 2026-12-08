import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { RateLimitConfig } from '../config/limits.js';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';

export const globalRateLimit = ({ windowMs, limit }: RateLimitConfig): RequestHandler =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res, next, options) => {
      if (!res.hasHeader('Retry-After')) {
        res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
      }
      next(new AppError(429, 'RATE_LIMITED', messages.RATE_LIMITED));
    },
  });
