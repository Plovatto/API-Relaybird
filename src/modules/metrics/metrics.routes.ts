import { Router, type RequestHandler } from 'express';
import type { RateLimitConfig } from '../../config/limits.js';
import { METRICS_PATH } from '../../config/metrics.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { tokensMatch } from '../../lib/tokens.js';
import { globalRateLimit } from '../../middleware/rate-limit.js';
import type { MetricsService } from './metrics.service.js';

const BEARER_PATTERN = /^Bearer (.+)$/i;

const bearerToken = (header: string | undefined): string =>
  (header === undefined ? undefined : BEARER_PATTERN.exec(header)?.[1]) ?? '';

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

const requireMetricsToken =
  (metricsToken: string): RequestHandler =>
  (req, _res, next) => {
    if (tokensMatch(metricsToken, bearerToken(req.get('authorization')))) {
      next();
      return;
    }
    next(new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED));
  };

export interface MetricsRouterDeps {
  service: MetricsService;
  metricsToken: string;
  rateLimit: RateLimitConfig;
}

export const createMetricsRouter = ({
  service,
  metricsToken,
  rateLimit,
}: MetricsRouterDeps): Router => {
  const router = Router();
  router.get(
    METRICS_PATH,
    noStore,
    globalRateLimit(rateLimit),
    requireMetricsToken(metricsToken),
    async (_req, res) => {
      res.json(await service.snapshot());
    },
  );
  return router;
};
