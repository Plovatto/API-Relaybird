import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { OFFLINE_REQUEUE } from '../../../src/config/conversations.js';
import { createLogger } from '../../../src/config/logger.js';
import { conversations, messages } from '../../../src/database/schema/index.js';
import {
  createConversationRequeue,
  createOfflineRequeue,
} from '../../../src/modules/conversations/index.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { createFakeTimers } from '../../helpers/fake-timers.js';
import { insertConversation, membershipIdOf } from '../../helpers/inbox-rows.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';

const spy = createRealtimeSpy();

let owner: TestAccount;
let membershipId: string;

beforeAll(async () => {
  owner = await createAccount(buildTestApp({ realtime: spy.realtime }));
  membershipId = await membershipIdOf(owner.userId);
});

const setup = (offline: boolean) => {
  const fake = createFakeTimers();
  const state = { offline };
  const offlineRequeue = createOfflineRequeue({
    db: sharedDb(),
    requeue: createConversationRequeue({
      db: sharedDb(),
      clock: () => new Date(),
      realtime: spy.realtime,
    }),
    isOffline: () => state.offline,
    timers: fake.timers,
    logger: createLogger({ level: 'silent' }),
  });
  return { fake, state, offlineRequeue };
};

const member = () => ({ organizationId: owner.organizationId, membershipId });

const assigned = () =>
  insertConversation(owner.organizationId, {
    status: 'assigned',
    assignedTo: membershipId,
    assignedAt: new Date(),
  });

const rowOf = async (id: string) =>
  only(await sharedDb().select().from(conversations).where(eq(conversations.id, id)));

describe('offline requeue', () => {
  it('RF-HUM-07 an agent offline for 5 minutes gets assigned conversations back in the queue', async () => {
    const { fake, offlineRequeue } = setup(true);
    const id = await assigned();

    offlineRequeue.schedule(member());
    expect(fake.scheduledDelays()).toEqual([OFFLINE_REQUEUE.requeueAfterMs]);
    fake.fire();

    await vi.waitFor(async () => {
      expect(await rowOf(id)).toMatchObject({ status: 'waiting', assignedTo: null });
    });
    const stored = await sharedDb().select().from(messages).where(eq(messages.conversationId, id));
    expect(stored).toMatchObject([{ authorType: 'system', content: 'requeued_offline' }]);
    const { visitorId } = await rowOf(id);
    expect(spy.visitorEventsOf(visitorId, 'conversation:status')).toContainEqual({
      status: 'waiting',
    });
    expect(spy.publishedTo(owner.organizationId)).toContainEqual(
      expect.objectContaining({
        event: 'conversation:upsert',
        payload: expect.objectContaining({ id, change: 'queued' }) as unknown,
      }),
    );
  });

  it('RF-HUM-07 a reconnect before the requeue keeps the conversation assigned', async () => {
    const { fake, state, offlineRequeue } = setup(true);
    const id = await assigned();

    offlineRequeue.schedule(member());
    state.offline = false;
    fake.fire();
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });

    expect(await rowOf(id)).toMatchObject({ status: 'assigned', assignedTo: membershipId });
  });

  it('RF-HUM-07 scheduling again replaces the pending requeue', () => {
    const { fake, offlineRequeue } = setup(true);

    offlineRequeue.schedule(member());
    offlineRequeue.schedule(member());

    expect(fake.active()).toHaveLength(1);
    offlineRequeue.stop();
    expect(fake.active()).toHaveLength(0);
  });

  it('RF-HUM-07 after a restart, assigned conversations of members who do not reconnect return to the queue', async () => {
    const { fake, offlineRequeue } = setup(true);
    const id = await assigned();

    await offlineRequeue.bootstrap();
    expect(fake.scheduledDelays()).toContain(
      OFFLINE_REQUEUE.graceMs + OFFLINE_REQUEUE.requeueAfterMs,
    );
    fake.fire();

    await vi.waitFor(async () => {
      expect(await rowOf(id)).toMatchObject({ status: 'waiting', assignedTo: null });
    });
  });

  it('RN-14 the requeue goes through the state service and skips conversations that changed meanwhile', async () => {
    const { fake, offlineRequeue } = setup(true);
    const open = await assigned();
    const closed = await insertConversation(owner.organizationId, {
      status: 'closed',
      closedAt: new Date(),
      closedBy: 'agent',
    });
    await sharedDb()
      .update(conversations)
      .set({ assignedTo: membershipId })
      .where(eq(conversations.id, closed));

    offlineRequeue.schedule(member());
    fake.fire();

    await vi.waitFor(async () => {
      expect((await rowOf(open)).status).toBe('waiting');
    });
    expect(await rowOf(closed)).toMatchObject({ status: 'closed', assignedTo: membershipId });
  });
});
