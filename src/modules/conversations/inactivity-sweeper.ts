import type { Logger } from 'pino';
import { INACTIVITY_LIMITS_MS, INACTIVITY_SWEEP } from '../../config/conversations.js';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import type { Timers } from '../../lib/timers.js';
import { createConversationEvents, type ConversationRealtime } from './conversation-events.js';
import { noopConversationWebhooks, type ConversationWebhooks } from './conversation-webhooks.js';
import { createConversationsService } from './conversations.service.js';
import {
  findDueConversations,
  findOldestActivityByStatus,
  lockDueConversation,
  type DueConversation,
} from './inactivity-sweeper.repository.js';
import { findConversationSummary } from './staff-conversations.repository.js';

export interface InactivitySweeperDeps {
  db: Database;
  clock: Clock;
  timers: Timers;
  realtime: ConversationRealtime;
  logger: Logger;
  webhooks?: ConversationWebhooks;
}

export const createInactivitySweeper = ({
  db,
  clock,
  timers,
  realtime,
  logger,
  webhooks = noopConversationWebhooks,
}: InactivitySweeperDeps) => {
  const conversations = createConversationsService({ clock });
  const events = createConversationEvents(realtime);
  let cancelTimer: (() => void) | undefined;
  let current: Promise<void> | undefined;
  let rerun = false;
  let stopped = true;

  const close = async ({ id, organizationId }: DueConversation): Promise<void> => {
    const closed = await db.transaction(async (tx) => {
      const locked = await lockDueConversation(tx, organizationId, id, clock());
      if (!locked) return undefined;
      await conversations.transition(tx, {
        organizationId,
        conversationId: id,
        from: locked.status,
        to: 'closed',
        closedBy: 'system',
        handoffEnabled: false,
      });
      const announcement = await conversations.recordSystemMessage(
        tx,
        organizationId,
        id,
        'closed_inactive',
      );
      return { announcement, visitorId: locked.visitorId };
    });
    if (!closed) return;
    const summary = await findConversationSummary(db, organizationId, id);
    if (!summary) return;
    events.conversationChanged(organizationId, summary, 'closed');
    events.messageStored(
      { id, visitorId: closed.visitorId },
      { message: closed.announcement, author: null, citations: [] },
    );
    events.visitorStatus({ visitorId: closed.visitorId, status: 'closed' }, null);
    await webhooks.closed(organizationId, id);
  };

  const closeBatch = async (due: DueConversation[]): Promise<number> => {
    let handled = 0;
    for (const conversation of due) {
      try {
        await close(conversation);
        handled += 1;
      } catch (error) {
        logger.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'inactive conversation could not be closed',
        );
      }
    }
    return handled;
  };

  const sweep = async (): Promise<void> => {
    for (;;) {
      const due = await findDueConversations(db, clock(), INACTIVITY_SWEEP.batchSize);
      const handled = await closeBatch(due);
      if (due.length < INACTIVITY_SWEEP.batchSize || handled === 0) return;
    }
  };

  const nextDelay = async (): Promise<number | null> => {
    const oldest = await findOldestActivityByStatus(db);
    if (oldest.length === 0) return null;
    const deadline = Math.min(
      ...oldest.map(
        ({ status, lastMessageAt }) => lastMessageAt.getTime() + INACTIVITY_LIMITS_MS[status],
      ),
    );
    return Math.max(deadline - clock().getTime(), INACTIVITY_SWEEP.minDelayMs);
  };

  const cycle = async (): Promise<void> => {
    try {
      await sweep();
      const delay = await nextDelay();
      if (delay !== null && !stopped) cancelTimer = timers.set(run, delay);
    } catch (error) {
      logger.error(
        { errorName: error instanceof Error ? error.name : 'UnknownError' },
        'inactivity sweep failed',
      );
      if (!stopped) cancelTimer = timers.set(run, INACTIVITY_SWEEP.minDelayMs);
    }
  };

  function run(): void {
    cancelTimer?.();
    cancelTimer = undefined;
    if (stopped) return;
    if (current) {
      rerun = true;
      return;
    }
    current = cycle().finally(() => {
      current = undefined;
      if (rerun) {
        rerun = false;
        run();
      }
    });
  }

  return {
    start: (): void => {
      stopped = false;
      run();
    },
    poke: run,
    idle: async (): Promise<void> => {
      while (current) await current;
    },
    stop: async (): Promise<void> => {
      stopped = true;
      cancelTimer?.();
      cancelTimer = undefined;
      await current;
    },
  };
};
