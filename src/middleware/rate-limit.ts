import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { RateLimitConfig } from '../config/limits.js';
import { actorKey } from '../lib/actor-key.js';
import { AppError } from '../lib/app-error.js';
import { messages } from '../lib/messages.js';

const buildRateLimit = (
  { windowMs, limit }: RateLimitConfig,
  keyGenerator?: (req: Request) => string,
): RequestHandler =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: (_req, res, next, options) => {
      if (!res.hasHeader('Retry-After')) {
        res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
      }
      next(new AppError(429, 'RATE_LIMITED', messages.RATE_LIMITED));
    },
  });

export const globalRateLimit = (config: RateLimitConfig): RequestHandler => buildRateLimit(config);

export const userRateLimit = (config: RateLimitConfig): RequestHandler =>
  buildRateLimit(config, (req) => (req.auth ? actorKey(req.auth) : 'anonymous'));

export const organizationRateLimit = (config: RateLimitConfig): RequestHandler =>
  buildRateLimit(config, (req) => req.membership?.organization.id ?? 'unknown');

export const publicKeyRateLimit = (config: RateLimitConfig): RequestHandler =>
  buildRateLimit(
    config,
    (req) => `${ipKeyGenerator(req.ip ?? 'unknown')}|${String(req.params['publicKey'])}`,
  );
