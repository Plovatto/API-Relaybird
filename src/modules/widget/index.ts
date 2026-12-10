import type { Router } from 'express';
import type { RateLimitConfig } from '../../config/limits.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { globalRateLimit, publicKeyRateLimit } from '../../middleware/rate-limit.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AuditService } from '../audit/index.js';
import { createVisitorResolver } from './visitor-auth.js';
import { createPageOriginRecorder } from './visitor-origin.js';
import { createWidgetPublicRouters } from './widget-public.routes.js';
import {
  createWidgetPublicService,
  type WidgetPublicServiceDeps,
} from './widget-public.service.js';
import { createWidgetSettingsRouter } from './widget-settings.routes.js';
import { createWidgetSettingsService } from './widget-settings.service.js';

export interface WidgetSettingsModuleDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  realtime?: RealtimeHub;
}

export const createWidgetSettingsModule = (deps: WidgetSettingsModuleDeps): { router: Router } => ({
  router: createWidgetSettingsRouter({ service: createWidgetSettingsService(deps) }),
});

export interface WidgetPublicModuleDeps extends WidgetPublicServiceDeps {
  configRateLimit: RateLimitConfig;
  sessionRateLimit: RateLimitConfig;
}

export const createWidgetPublicModule = ({
  configRateLimit,
  sessionRateLimit,
  ...deps
}: WidgetPublicModuleDeps): { configRouter: Router; sessionsRouter: Router } =>
  createWidgetPublicRouters({
    service: createWidgetPublicService(deps),
    configRateLimit: publicKeyRateLimit(configRateLimit),
    sessionRateLimit: globalRateLimit(sessionRateLimit),
  });

export const createVisitorSocketAccess = (db: Database) => ({
  resolveVisitor: createVisitorResolver(db),
  recordPageOrigin: createPageOriginRecorder(db),
});

export { registerWidgetSettingsOpenApi } from './widget-settings.openapi.js';
export { registerWidgetPublicOpenApi } from './widget-public.openapi.js';
export { createVisitorAuth, createVisitorResolver, getVisitor } from './visitor-auth.js';
export type {
  ResolveVisitor,
  ResolveVisitorInput,
  VisitorAuth,
  VisitorContext,
} from './visitor-auth.js';
export { installationOrigin } from './allowed-domains.js';
export { createPageOriginRecorder } from './visitor-origin.js';
