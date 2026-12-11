import type { Database } from '../../database/client.js';
import type { Conversation, ConversationStatus, Message } from '../../database/schema/index.js';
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
import type { InactivityPort } from './inactivity-port.js';
import { insertSystemMessage } from './messages.repository.js';
import { lockAssignedConversationIds } from './requeue.repository.js';
import type { SystemMessageKey } from './system-messages.js';

export interface ConversationsServiceDeps {
  clock: Clock;
  inactivity?: Pick<InactivityPort, 'poke'>;
}

export type ConversationTransition = TransitionTarget & {
  organizationId: string;
  conversationId: string;
  from: ConversationStatus;
  handoffEnabled: boolean;
};

export type RequeueKey = Extract<SystemMessageKey, 'requeued_offline' | 'requeued_member_removed'>;

export interface RequeuedConversation {
  organizationId: string;
  conversationId: string;
  announcement: Message;
}

export const createConversationsService = ({ clock, inactivity }: ConversationsServiceDeps) => {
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

  const createForOpenVisitor = async (
    db: Database,
    organizationId: string,
    input: Omit<NewVisitorConversation, 'now'>,
  ): Promise<Conversation> => {
    const created = await createForVisitor(db, organizationId, { ...input, now: clock() });
    inactivity?.poke();
    return created;
  };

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

  const requeueAssigned = async (
    db: Database,
    {
      organizationId,
      membershipId,
      key,
    }: { organizationId: string; membershipId: string; key: RequeueKey },
  ): Promise<RequeuedConversation[]> => {
    const ids = await lockAssignedConversationIds(db, organizationId, membershipId);
    const requeued: RequeuedConversation[] = [];
    for (const conversationId of ids) {
      await transitionConversation(db, {
        organizationId,
        conversationId,
        from: 'assigned',
        to: 'waiting',
        handoffEnabled: true,
      });
      const announcement = await recordSystemMessage(db, organizationId, conversationId, key);
      requeued.push({ organizationId, conversationId, announcement });
    }
    return requeued;
  };

  return {
    requeueAssigned,
    transition: transitionConversation,
    findOpen,
    create: createForOpenVisitor,
    recordSystemMessage,
  };
};

export type ConversationsService = ReturnType<typeof createConversationsService>;
