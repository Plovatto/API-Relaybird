import {
  createConversationsService,
  type ConversationsService,
  type ConversationsServiceDeps,
} from './conversations.service.js';

export type ConversationsModuleDeps = ConversationsServiceDeps;

export const createConversationsModule = (
  deps: ConversationsModuleDeps,
): { service: ConversationsService } => ({
  service: createConversationsService(deps),
});

export { assertTransition, canTransition, CONVERSATION_TRANSITIONS } from './conversation.state.js';
export type { ConversationsService, ConversationTransition } from './conversations.service.js';
export { SYSTEM_MESSAGE_KEYS, type SystemMessageKey } from './system-messages.js';
export { agentFirstName, toVisitorMessage, type VisitorMessageRow } from './visitor-message.js';
