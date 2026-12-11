import type { RequestHandler, Router } from 'express';
import type { Logger } from 'pino';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import type { StaffSocketPort } from '../../sockets/staff-port.js';
import type { AnswerEngine } from '../assistant/answer-engine.js';
import type { AuditService } from '../audit/index.js';
import { createConversationDeletionRouter } from './conversation-deletion.routes.js';
import { createConversationDeletionService } from './conversation-deletion.service.js';
import { findConversationOrganization } from './conversations.repository.js';
import { createConversationsService } from './conversations.service.js';
import type { InactivityPort } from './inactivity-port.js';
import { createVisitorMessageLimits } from './visitor-message-limits.js';
import { createVisitorActionsService } from './visitor-actions.service.js';
import { createVisitorMessagesService } from './visitor-messages.service.js';
import type { VisitorMessagingPort } from './visitor-messaging-port.js';
import { createStaffConversationsRouter } from './staff-conversations.routes.js';
import { createStaffConversationsService } from './staff-conversations.service.js';
import { createStaffConversationDetailRouter } from './staff-conversation-detail.routes.js';
import { createStaffConversationDetailService } from './staff-conversation-detail.service.js';
import { createStaffMessagesRouter } from './staff-messages.routes.js';
import { createStaffMessagesService } from './staff-messages.service.js';
import { createStaffTransitionsRouter } from './staff-transitions.routes.js';
import { createStaffTransitionsService } from './staff-transitions.service.js';
import { createWidgetMessagesRouter } from './widget-messages.routes.js';

export interface VisitorMessagingModuleDeps {
  db: Database;
  clock: Clock;
  logger: Logger;
  engine: Pick<AnswerEngine, 'answer'>;
  requireVisitor: RequestHandler;
  port: VisitorMessagingPort;
  realtime?: RealtimeHub;
  inactivity?: InactivityPort;
}

export const createVisitorMessagingModule = ({
  db,
  clock,
  logger,
  engine,
  requireVisitor,
  port,
  realtime = noopRealtimeHub,
  inactivity,
}: VisitorMessagingModuleDeps): { router: Router } => {
  const conversations = createConversationsService({
    clock,
    ...(inactivity ? { inactivity } : {}),
  });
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

export const createStaffConversationAccess = (db: Database) => ({
  findConversationOrganization: (organizationId: string, conversationId: string) =>
    findConversationOrganization(db, organizationId, conversationId),
});

export interface StaffConversationsModuleDeps {
  db: Database;
}

export const createStaffConversationsModule = ({
  db,
}: StaffConversationsModuleDeps): { router: Router } => ({
  router: createStaffConversationsRouter({ service: createStaffConversationsService(db) }),
});

export { registerStaffConversationsOpenApi } from './staff-conversations.openapi.js';
export { agentFirstName, toVisitorMessage, type VisitorMessageRow } from './visitor-message.js';
export { createVisitorMessagingPort, type VisitorMessagingPort } from './visitor-messaging-port.js';
export { registerWidgetMessagesOpenApi } from './widget-messages.openapi.js';

export const createStaffConversationDetailModule = ({
  db,
}: {
  db: Database;
}): { router: Router } => ({
  router: createStaffConversationDetailRouter({
    service: createStaffConversationDetailService({ db }),
  }),
});

export { registerStaffConversationDetailOpenApi } from './staff-conversation-detail.openapi.js';

export const createStaffTransitionsModule = ({
  db,
  clock,
  realtime = noopRealtimeHub,
  inactivity,
}: {
  db: Database;
  clock: Clock;
  realtime?: RealtimeHub;
  inactivity?: InactivityPort;
}): { router: Router } => ({
  router: createStaffTransitionsRouter({
    service: createStaffTransitionsService({
      db,
      clock,
      realtime,
      ...(inactivity ? { inactivity } : {}),
    }),
  }),
});

export const createConversationDeletionModule = ({
  db,
  audit,
  realtime = noopRealtimeHub,
}: {
  db: Database;
  audit: AuditService;
  realtime?: RealtimeHub;
}): { router: Router } => ({
  router: createConversationDeletionRouter({
    service: createConversationDeletionService({ db, audit, realtime }),
  }),
});

export { registerConversationDeletionOpenApi } from './conversation-deletion.openapi.js';

export { createInactivityPort, type InactivityPort } from './inactivity-port.js';
export { createInactivitySweeper } from './inactivity-sweeper.js';
export { registerStaffTransitionsOpenApi } from './staff-transitions.openapi.js';

export const createStaffMessagesModule = ({
  db,
  clock,
  logger,
  port,
  realtime = noopRealtimeHub,
}: {
  db: Database;
  clock: Clock;
  logger: Logger;
  port: StaffSocketPort;
  realtime?: RealtimeHub;
}): { router: Router } => {
  const service = createStaffMessagesService({ db, clock, logger, realtime });
  port.bind({ handleMessage: service.handleSocketMessage });
  return {
    router: createStaffMessagesRouter({ service, messageLimiter: port.messageLimiter }),
  };
};

export { registerStaffMessagesOpenApi } from './staff-messages.openapi.js';
