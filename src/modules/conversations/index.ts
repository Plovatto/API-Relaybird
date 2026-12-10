import type { RequestHandler, Router } from 'express';
import type { Logger } from 'pino';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AnswerEngine } from '../assistant/answer-engine.js';
import {
  createConversationsService,
  type ConversationsService,
  type ConversationsServiceDeps,
} from './conversations.service.js';
import { createVisitorMessageLimits } from './visitor-message-limits.js';
import { createVisitorActionsService } from './visitor-actions.service.js';
import { createVisitorMessagesService } from './visitor-messages.service.js';
import type { VisitorMessagingPort } from './visitor-messaging-port.js';
import { createWidgetMessagesRouter } from './widget-messages.routes.js';

export type ConversationsModuleDeps = ConversationsServiceDeps;

export const createConversationsModule = (
  deps: ConversationsModuleDeps,
): { service: ConversationsService } => ({
  service: createConversationsService(deps),
});

export interface VisitorMessagingModuleDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  engine: Pick<AnswerEngine, 'answer'>;
  requireVisitor: RequestHandler;
  port: VisitorMessagingPort;
  realtime?: RealtimeHub;
}

export const createVisitorMessagingModule = ({
  db,
  clock,
  logger,
  engine,
  requireVisitor,
  port,
  realtime = noopRealtimeHub,
}: VisitorMessagingModuleDeps): { router: Router } => {
  const conversations = createConversationsService({ clock });
  const service = createVisitorMessagesService({
    db,
    clock,
    logger,
    engine,
    realtime,
    conversations,
    limits: createVisitorMessageLimits({ db, clock }),
  });
  const actions = createVisitorActionsService({ db, clock, conversations, realtime });
  port.bind(service.handleSocketMessage);
  return {
    router: createWidgetMessagesRouter({
      service,
      actions,
      requireVisitor,
      messageLimiter: port.messageLimiter,
      actionLimiter: port.actionLimiter,
    }),
  };
};

export { assertTransition, canTransition, CONVERSATION_TRANSITIONS } from './conversation.state.js';
export type { ConversationsService, ConversationTransition } from './conversations.service.js';
export { SYSTEM_MESSAGE_KEYS, type SystemMessageKey } from './system-messages.js';
export { agentFirstName, toVisitorMessage, type VisitorMessageRow } from './visitor-message.js';
export { createVisitorMessagingPort, type VisitorMessagingPort } from './visitor-messaging-port.js';
export { registerWidgetMessagesOpenApi } from './widget-messages.openapi.js';
