import type { RequestHandler } from 'express';
import helmet from 'helmet';
import { HSTS_MAX_AGE_SECONDS } from '../config/limits.js';

export const securityHeaders = (): RequestHandler =>
  helmet({
    strictTransportSecurity: { maxAge: HSTS_MAX_AGE_SECONDS, includeSubDomains: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    xContentTypeOptions: true,
  });
