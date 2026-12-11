import type { Database } from '../../database/client.js';
import type { Conversation, ConversationStatus } from '../../database/schema/index.js';
import type { Clock } from '../../lib/clock.js';
import { assertTransition, invalidTransition } from './conversation.state.js';
import {
  createForVisitor,
  touchLastMessage,
  findOpenForVisitor,
  transition,
  type NewVisitorConversation,
  type TransitionTarget,
} from './conversations.repository.js';
import { insertSystemMessage } from './messages.repository.js';
import type { SystemMessageKey } from './system-messages.js';

export interface ConversationsServiceDeps {
  clock: Clock;
}

export type ConversationTransition = TransitionTarget & {
  organizationId: string;
  conversationId: string;
  from: ConversationStatus;
  handoffEnabled: boolean;
};

export const createConversationsService = ({ clock }: ConversationsServiceDeps) => {
  const transitionConversation = async (
    db: Database,
    { organizationId, handoffEnabled, ...input }: ConversationTransition,
  ): Promise<Conversation> => {
    assertTransition(input.from, input.to, { handoffEnabled });
    const row = await transition(db, organizationId, { ...input, now: clock() });
    if (!row) throw invalidTransition();
    return row;
  };

  const findOpen = (
    db: Database,
    organizationId: string,
    visitorId: string,
  ): Promise<Conversation | undefined> => findOpenForVisitor(db, organizationId, visitorId);

  const createForOpenVisitor = (
    db: Database,
    organizationId: string,
    input: Omit<NewVisitorConversation, 'now'>,
  ): Promise<Conversation> => createForVisitor(db, organizationId, { ...input, now: clock() });

  const recordSystemMessage = async (
    db: Database,
    organizationId: string,
    conversationId: string,
    key: SystemMessageKey,
    authorMembershipId?: string,
  ) => {
    const now = clock();
    const row = await insertSystemMessage(db, organizationId, {
      conversationId,
      key,
      now,
      ...(authorMembershipId === undefined ? {} : { authorMembershipId }),
    });
    await touchLastMessage(db, organizationId, conversationId, now);
    return row;
  };

  return {
    transition: transitionConversation,
    findOpen,
    create: createForOpenVisitor,
    recordSystemMessage,
  };
};

export type ConversationsService = ReturnType<typeof createConversationsService>;
