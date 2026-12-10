import type { Router } from 'express';
import { PLAYGROUND_RATE_LIMIT } from '../../config/assistant.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { userRateLimit } from '../../middleware/rate-limit.js';
import type { AuditService } from '../audit/index.js';
import type { AnswerEngine } from './answer-engine.js';
import { createAssistantRouter } from './assistant.routes.js';
import { createAssistantService } from './assistant.service.js';
import { createPlaygroundService } from './playground.service.js';

export interface AssistantModuleDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  engine: AnswerEngine;
}

export const createAssistantModule = (deps: AssistantModuleDeps): { router: Router } => {
  const { db, clock, engine } = deps;
  return {
    router: createAssistantRouter({
      service: createAssistantService(deps),
      playground: createPlaygroundService({ db, clock, engine }),
      playgroundRateLimit: userRateLimit(PLAYGROUND_RATE_LIMIT),
    }),
  };
};

export { registerAssistantOpenApi } from './assistant.openapi.js';
export { getAssistantSettings } from './assistant.service.js';
export type { AssistantSettingsResponse } from './assistant.model.js';
export { createAnswerEngine } from './answer-engine.js';
export type {
  AnswerEngine,
  AnswerEngineDeps,
  AnswerOutcome,
  AnswerRequest,
  AnswerResult,
  AnswerTimings,
  RetrievedChunk,
} from './answer-engine.js';
