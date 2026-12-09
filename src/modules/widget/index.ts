import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AuditService } from '../audit/index.js';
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

export { registerWidgetSettingsOpenApi } from './widget-settings.openapi.js';
