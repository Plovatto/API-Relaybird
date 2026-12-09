import type { ConversationStatus } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import { conversationsMessages } from './conversations.messages.js';

export const CONVERSATION_TRANSITIONS: Readonly<
  Record<ConversationStatus, readonly ConversationStatus[]>
> = {
  ai: ['waiting', 'closed'],
  waiting: ['assigned', 'closed'],
  assigned: ['waiting', 'ai', 'closed'],
  closed: [],
};

export interface TransitionContext {
  handoffEnabled: boolean;
}

export const canTransition = (
  from: ConversationStatus,
  to: ConversationStatus,
  { handoffEnabled }: TransitionContext,
): boolean => {
  if (!CONVERSATION_TRANSITIONS[from].includes(to)) return false;
  return handoffEnabled || from !== 'ai' || to !== 'waiting';
};

export const invalidTransition = (): AppError =>
  new AppError(400, 'INVALID_TRANSITION', conversationsMessages.INVALID_TRANSITION);

export const assertTransition = (
  from: ConversationStatus,
  to: ConversationStatus,
  context: TransitionContext,
): void => {
  if (!canTransition(from, to, context)) throw invalidTransition();
};
