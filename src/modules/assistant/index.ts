import type { Router } from 'express';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { AuditService } from '../audit/index.js';
import { createAssistantRouter } from './assistant.routes.js';
import { createAssistantService } from './assistant.service.js';

export interface AssistantModuleDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
}

export const createAssistantModule = (deps: AssistantModuleDeps): { router: Router } => ({
  router: createAssistantRouter({ service: createAssistantService(deps) }),
});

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
