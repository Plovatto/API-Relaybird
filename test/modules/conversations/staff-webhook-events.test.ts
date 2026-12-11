import { eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { INACTIVITY_LIMITS_MS } from '../../../src/config/conversations.js';
import { createLogger } from '../../../src/config/logger.js';
import { memberships } from '../../../src/database/schema/index.js';
import {
  createConversationWebhooks,
  createInactivitySweeper,
} from '../../../src/modules/conversations/index.js';
import { createWebhookEventsPort } from '../../../src/modules/webhooks/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { createFakeTimers } from '../../helpers/fake-timers.js';
import { insertConversation } from '../../helpers/inbox-rows.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import {
  deliveredEvents,
  deliveredTypes,
  subscribeToAllEvents,
} from '../../helpers/webhook-event-rows.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');

let app: ReturnType<typeof buildTestApp>;
let owner: TestAccount;

beforeAll(async () => {
  app = buildTestApp({ clock: () => NOW });
  owner = await createAccount(app);
  await sharedDb()
    .update(memberships)
    .set({ displayName: 'Ana Souza' })
    .where(eq(memberships.organizationId, owner.organizationId));
  await subscribeToAllEvents(owner.organizationId);
});

const act = (conversationId: string, action: 'claim' | 'release' | 'close') =>
  request(app)
    .post(`/api/orgs/${owner.organizationId}/conversations/${conversationId}/${action}`)
    .set('Origin', webOrigin)
    .set('Cookie', owner.cookie);

const membershipId = async (): Promise<string> =>
  only(
    await sharedDb()
      .select()
      .from(memberships)
      .where(eq(memberships.organizationId, owner.organizationId)),
  ).id;

const eventsFor = async (conversationId: string) =>
  (await deliveredEvents(owner.organizationId)).filter(
    ({ payload }) => payload['conversationId'] === conversationId,
  );

describe('staff conversation webhook events', () => {
  it('a claim sends conversation.assigned with the effective display name', async () => {
    const id = await insertConversation(owner.organizationId, {
      status: 'waiting',
      handoffAt: NOW,
    });

    const response = await act(id, 'claim');

    expect(response.status).toBe(200);
    expect(await eventsFor(id)).toMatchObject([
      {
        type: 'conversation.assigned',
        payload: {
          conversationId: id,
          assignee: { membershipId: await membershipId(), displayName: 'Ana Souza' },
          assignedAt: NOW.toISOString(),
          inboxUrl: `${webOrigin}/en/app/inbox?c=${id}`,
        },
      },
    ]);
  });

  it('a release sends no handoff_requested', async () => {
    const id = await insertConversation(owner.organizationId, {
      status: 'assigned',
      assignedTo: await membershipId(),
      assignedAt: NOW,
    });

    const response = await act(id, 'release');

    expect(response.status).toBe(200);
    expect(await eventsFor(id)).toEqual([]);
  });

  it('an agent close sends conversation.closed with closedBy agent', async () => {
    const id = await insertConversation(owner.organizationId, { status: 'ai' });

    const response = await act(id, 'close');

    expect(response.status).toBe(200);
    expect(await eventsFor(id)).toMatchObject([
      {
        type: 'conversation.closed',
        payload: { conversationId: id, closedBy: 'agent', closedAt: NOW.toISOString() },
      },
    ]);
  });

  it('an inactivity close sends conversation.closed with closedBy system', async () => {
    const id = await insertConversation(owner.organizationId, {
      status: 'ai',
      lastMessageAt: new Date(NOW.getTime() - INACTIVITY_LIMITS_MS.ai - 1000),
    });
    const logger = createLogger({ level: 'silent' });
    const sweeper = createInactivitySweeper({
      db: sharedDb(),
      clock: () => NOW,
      timers: createFakeTimers().timers,
      realtime: createRealtimeSpy().realtime,
      logger,
      webhooks: createConversationWebhooks({
        db: sharedDb(),
        webhooks: createWebhookEventsPort({ db: sharedDb(), clock: () => NOW, logger }),
        webOrigin,
      }),
    });

    sweeper.start();
    await sweeper.idle();
    await sweeper.stop();

    expect(await eventsFor(id)).toMatchObject([
      {
        type: 'conversation.closed',
        payload: { conversationId: id, closedBy: 'system', closedAt: NOW.toISOString() },
      },
    ]);
    expect(await deliveredTypes(owner.organizationId)).not.toContain(
      'conversation.handoff_requested',
    );
  });
});
