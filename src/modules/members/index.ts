import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AuditService } from '../audit/index.js';
import type { InactivityPort } from '../conversations/index.js';
import { createMembersRouter } from './members.routes.js';
import { createMembersService } from './members.service.js';

export interface MembersModuleDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  realtime?: RealtimeHub;
  inactivity?: InactivityPort;
}

export const createMembersModule = (deps: MembersModuleDeps): { router: Router } => ({
  router: createMembersRouter({ service: createMembersService(deps) }),
});

export { registerMembersOpenApi } from './members.openapi.js';
