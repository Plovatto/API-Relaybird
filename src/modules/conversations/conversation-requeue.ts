import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { InactivityPort } from './inactivity-port.js';
import { createConversationEvents, type ConversationRealtime } from './conversation-events.js';
import {
  createConversationsService,
  type RequeuedConversation,
  type RequeueKey,
} from './conversations.service.js';
import { findConversationSummary } from './staff-conversations.repository.js';

export interface ConversationRequeueDeps {
  db: Database;
  clock: Clock;
  realtime: ConversationRealtime;
  inactivity?: Pick<InactivityPort, 'poke'>;
}

export interface RequeueTarget {
  organizationId: string;
  membershipId: string;
  key: RequeueKey;
}

export const createConversationRequeue = ({
  db,
  clock,
  realtime,
  inactivity,
}: ConversationRequeueDeps) => {
  const conversations = createConversationsService({ clock });
  const events = createConversationEvents(realtime);

  const requeueAssigned = (tx: Database, target: RequeueTarget): Promise<RequeuedConversation[]> =>
    conversations.requeueAssigned(tx, target);

  const publish = async (requeued: readonly RequeuedConversation[]): Promise<void> => {
    if (requeued.length > 0) inactivity?.poke();
    for (const { organizationId, conversationId, announcement } of requeued) {
      const summary = await findConversationSummary(db, organizationId, conversationId);
      if (!summary) continue;
      const target = { id: conversationId, visitorId: summary.visitor.id };
      events.conversationChanged(organizationId, summary, 'queued');
      events.messageStored(target, { message: announcement, author: null, citations: [] });
      events.visitorStatus({ visitorId: target.visitorId, status: summary.status }, null);
    }
  };

  const requeueMember = async (target: RequeueTarget): Promise<number> => {
    const requeued = await db.transaction((tx) => requeueAssigned(tx, target));
    await publish(requeued);
    return requeued.length;
  };

  return { requeueAssigned, publish, requeueMember };
};

export type ConversationRequeue = ReturnType<typeof createConversationRequeue>;
