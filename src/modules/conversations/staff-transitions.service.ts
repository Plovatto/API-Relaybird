import { ASSIGNED_CONVERSATIONS_LIMIT } from '../../config/conversations.js';
import type { Database } from '../../database/client.js';
import type { ConversationStatus, Role } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import {
  createConversationEvents,
  type ConversationChange,
  type ConversationRealtime,
} from './conversation-events.js';
import { noopConversationWebhooks, type ConversationWebhooks } from './conversation-webhooks.js';
import type { InactivityPort } from './inactivity-port.js';
import { invalidTransition } from './conversation.state.js';
import { conversationsMessages } from './conversations.messages.js';
import type { TransitionTarget } from './conversations.repository.js';
import { createConversationsService } from './conversations.service.js';
import { findConversationSummary } from './staff-conversations.repository.js';
import {
  countAssignedTo,
  findMemberDisplayName,
  lockConversation,
  lockMembership,
  type LockedConversation,
} from './staff-transitions.repository.js';
import type { SystemMessageKey } from './system-messages.js';

export interface StaffActor {
  membershipId: string;
  role: Role;
  userId: string;
}

export interface StaffTransitionsDeps {
  db: Database;
  clock: Clock;
  realtime: ConversationRealtime;
  inactivity?: Pick<InactivityPort, 'poke'>;
  webhooks?: ConversationWebhooks;
}

interface TransitionPlan {
  from: readonly ConversationStatus[];
  target: () => TransitionTarget;
  key: SystemMessageKey;
  change: ConversationChange;
}

const SUPERVISOR_ROLES: readonly Role[] = ['owner', 'admin'];

const notFound = (): AppError => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const conversationClosed = (): AppError =>
  new AppError(409, 'CONVERSATION_CLOSED', conversationsMessages.CONVERSATION_CLOSED);

const forbidden = (): AppError => new AppError(403, 'FORBIDDEN', messages.FORBIDDEN);

const assertMayAct = (actor: StaffActor, { status, assignedTo }: LockedConversation): void => {
  if (status !== 'assigned') return;
  if (assignedTo === actor.membershipId || SUPERVISOR_ROLES.includes(actor.role)) return;
  throw forbidden();
};

const PLANS = {
  release: {
    from: ['assigned'],
    target: () => ({ to: 'waiting' }),
    key: 'released_to_queue',
    change: 'released',
  },
  returnToAi: {
    from: ['assigned'],
    target: () => ({ to: 'ai' }),
    key: 'returned_to_ai',
    change: 'returned',
  },
  close: {
    from: ['ai', 'waiting', 'assigned'],
    target: () => ({ to: 'closed', closedBy: 'agent' }),
    key: 'closed_by_agent',
    change: 'closed',
  },
} as const satisfies Record<string, TransitionPlan>;

export const createStaffTransitionsService = ({
  db,
  clock,
  realtime,
  inactivity,
  webhooks = noopConversationWebhooks,
}: StaffTransitionsDeps) => {
  const conversations = createConversationsService({ clock });
  const events = createConversationEvents(realtime);

  const lockOpen = async (
    tx: Database,
    organizationId: string,
    conversationId: string,
  ): Promise<LockedConversation> => {
    const locked = await lockConversation(tx, organizationId, conversationId);
    if (!locked) throw notFound();
    if (locked.status === 'closed') throw conversationClosed();
    return locked;
  };

  const publish = async (
    organizationId: string,
    conversationId: string,
    actor: StaffActor,
    change: ConversationChange,
    announcement: Awaited<ReturnType<typeof conversations.recordSystemMessage>>,
  ) => {
    const [summary, displayName] = await Promise.all([
      findConversationSummary(db, organizationId, conversationId),
      findMemberDisplayName(db, organizationId, actor.membershipId),
    ]);
    if (!summary) throw notFound();
    inactivity?.poke();
    const target = { id: conversationId, visitorId: summary.visitor.id };
    events.conversationChanged(organizationId, summary, change);
    events.messageStored(target, {
      message: announcement,
      author: displayName === null ? null : { membershipId: actor.membershipId, displayName },
      citations: [],
    });
    events.visitorStatus({ visitorId: target.visitorId, status: summary.status }, displayName);
    if (change === 'assigned') await webhooks.assigned(organizationId, conversationId);
    if (change === 'closed') await webhooks.closed(organizationId, conversationId);
    return { conversation: summary };
  };

  const claim = async (organizationId: string, conversationId: string, actor: StaffActor) => {
    const announcement = await db.transaction(async (tx) => {
      await lockMembership(tx, organizationId, actor.membershipId);
      const locked = await lockOpen(tx, organizationId, conversationId);
      if (locked.status === 'assigned') {
        throw new AppError(
          409,
          'CONVERSATION_ALREADY_ASSIGNED',
          conversationsMessages.CONVERSATION_ALREADY_ASSIGNED,
        );
      }
      if (locked.status !== 'waiting') throw invalidTransition();
      const used = await countAssignedTo(tx, organizationId, actor.membershipId);
      if (used >= ASSIGNED_CONVERSATIONS_LIMIT) {
        throw new AppError(422, 'LIMIT_ASSIGNED', conversationsMessages.LIMIT_ASSIGNED, {
          limit: ASSIGNED_CONVERSATIONS_LIMIT,
          used,
        });
      }
      await conversations.transition(tx, {
        organizationId,
        conversationId,
        from: 'waiting',
        to: 'assigned',
        assignedTo: actor.membershipId,
        handoffEnabled: true,
      });
      return conversations.recordSystemMessage(
        tx,
        organizationId,
        conversationId,
        'agent_joined',
        actor.membershipId,
      );
    });
    return publish(organizationId, conversationId, actor, 'assigned', announcement);
  };

  const leave =
    (plan: TransitionPlan) =>
    async (organizationId: string, conversationId: string, actor: StaffActor) => {
      const announcement = await db.transaction(async (tx) => {
        const locked = await lockOpen(tx, organizationId, conversationId);
        if (!plan.from.includes(locked.status)) throw invalidTransition();
        assertMayAct(actor, locked);
        await conversations.transition(tx, {
          organizationId,
          conversationId,
          from: locked.status,
          ...plan.target(),
          handoffEnabled: true,
        });
        return conversations.recordSystemMessage(
          tx,
          organizationId,
          conversationId,
          plan.key,
          actor.membershipId,
        );
      });
      return publish(organizationId, conversationId, actor, plan.change, announcement);
    };

  return {
    claim,
    release: leave(PLANS.release),
    returnToAi: leave(PLANS.returnToAi),
    close: leave(PLANS.close),
  };
};

export type StaffTransitionsService = ReturnType<typeof createStaffTransitionsService>;
