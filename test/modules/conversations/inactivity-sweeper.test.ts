import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { INACTIVITY_LIMITS_MS, INACTIVITY_SWEEP } from '../../../src/config/conversations.js';
import { createLogger } from '../../../src/config/logger.js';
import {
  conversations,
  messages,
  type ConversationStatus,
  type NewConversation,
} from '../../../src/database/schema/index.js';
import { createConversationsService } from '../../../src/modules/conversations/conversations.service.js';
import {
  findDueConversations,
  lockDueConversation,
} from '../../../src/modules/conversations/inactivity-sweeper.repository.js';
import { createInactivitySweeper } from '../../../src/modules/conversations/inactivity-sweeper.js';
import { STAFF_EVENTS } from '../../../src/sockets/staff-contracts.js';
import { VISITOR_EVENTS } from '../../../src/sockets/visitor-contracts.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { createAccount } from '../../helpers/auth.js';
import { createFakeTimers } from '../../helpers/fake-timers.js';
import { insertConversation } from '../../helpers/inbox-rows.js';
import { createRealtimeSpy } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import { PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;

let organizationId: string;
let currentTime = NOW;

beforeAll(async () => {
  organizationId = (await createAccount(buildTestApp())).organizationId;
});

beforeEach(async () => {
  currentTime = NOW;
  await sharedDb().delete(conversations);
});

const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const setup = () => {
  const spy = createRealtimeSpy();
  const fake = createFakeTimers();
  const sweeper = createInactivitySweeper({
    db: sharedDb(),
    clock: () => currentTime,
    timers: fake.timers,
    realtime: spy.realtime,
    logger: createLogger({ level: 'silent' }),
  });
  return { spy, fake, sweeper };
};

const open = (
  status: ConversationStatus,
  lastMessageAt: Date,
  extra: Partial<NewConversation> = {},
) => insertConversation(organizationId, { status, lastMessageAt, ...extra });

const rowOf = async (conversationId: string) =>
  only(await sharedDb().select().from(conversations).where(eq(conversations.id, conversationId)));

const sweepOnce = async () => {
  const world = setup();
  world.sweeper.start();
  await world.sweeper.idle();
  return world;
};

describe('inactivity sweeper', () => {
  it('RF-HUM-09 an ai conversation without messages for 30 minutes closes', async () => {
    const id = await open('ai', ago(INACTIVITY_LIMITS_MS.ai));
    await sweepOnce();
    expect(await rowOf(id)).toMatchObject({ status: 'closed' });
  });

  it('RF-HUM-09 an assigned conversation without messages for 2 hours closes', async () => {
    const id = await open('assigned', ago(2 * 60 * MINUTE_MS));
    await sweepOnce();
    expect(await rowOf(id)).toMatchObject({ status: 'closed' });
  });

  it('RF-HUM-09 a waiting conversation closes after 24 hours', async () => {
    const stale = await open('waiting', ago(24 * 60 * MINUTE_MS));
    const twoHours = await open('waiting', ago(2 * 60 * MINUTE_MS));
    await sweepOnce();
    expect(await rowOf(stale)).toMatchObject({ status: 'closed' });
    expect(await rowOf(twoHours)).toMatchObject({ status: 'waiting' });
  });

  it('RF-HUM-09 one second before the deadline the conversation stays open', async () => {
    const id = await open('ai', ago(INACTIVITY_LIMITS_MS.ai - SECOND_MS));
    await sweepOnce();
    expect(await rowOf(id)).toMatchObject({ status: 'ai' });
  });

  it('RF-HUM-09 the close stores the system closer and publishes to staff and the visitor', async () => {
    const id = await open('ai', ago(INACTIVITY_LIMITS_MS.ai + SECOND_MS));
    const { spy } = await sweepOnce();
    const row = await rowOf(id);
    expect(row).toMatchObject({ status: 'closed', closedBy: 'system' });
    expect(row.closedAt).toEqual(NOW);
    const stored = await sharedDb().select().from(messages).where(eq(messages.conversationId, id));
    expect(stored).toMatchObject([{ authorType: 'system', content: 'closed_inactive' }]);
    expect(spy.publishedTo(organizationId)).toMatchObject([
      {
        event: STAFF_EVENTS.conversationUpsert,
        payload: { id, status: 'closed', change: 'closed' },
      },
    ]);
    expect(spy.conversationEventsOf(id, STAFF_EVENTS.messageNew)).toHaveLength(1);
    expect(spy.visitorEventsOf(row.visitorId, VISITOR_EVENTS.messageNew)).toHaveLength(1);
    expect(spy.visitorEventsOf(row.visitorId, VISITOR_EVENTS.conversationStatus)).toEqual([
      { status: 'closed' },
    ]);
  });

  it('RNF-14 with no open conversation the sweeper schedules nothing until poked', async () => {
    const { fake, sweeper } = await sweepOnce();
    expect(fake.active()).toHaveLength(0);
    await open('ai', ago(MINUTE_MS));
    sweeper.poke();
    await sweeper.idle();
    expect(fake.active()).toHaveLength(1);
  });

  it('the next run is scheduled at the earliest deadline', async () => {
    await open('ai', ago(10 * MINUTE_MS));
    await open('waiting', ago(MINUTE_MS));
    const { fake } = await sweepOnce();
    expect(fake.scheduledDelays()).toEqual([INACTIVITY_LIMITS_MS.ai - 10 * MINUTE_MS]);
  });

  it('the next run is never sooner than 60 seconds', async () => {
    await open('ai', ago(INACTIVITY_LIMITS_MS.ai - 5 * SECOND_MS));
    const { fake } = await sweepOnce();
    expect(fake.scheduledDelays()).toEqual([INACTIVITY_SWEEP.minDelayMs]);
  });

  it('a poke after a transition brings the deadline forward', async () => {
    const id = await open('waiting', ago(MINUTE_MS));
    const { fake, sweeper } = await sweepOnce();
    expect(fake.scheduledDelays()).toEqual([INACTIVITY_LIMITS_MS.waiting - MINUTE_MS]);
    await sharedDb()
      .update(conversations)
      .set({ status: 'ai', lastMessageAt: ago(MINUTE_MS) })
      .where(eq(conversations.id, id));
    sweeper.poke();
    await sweeper.idle();
    expect(fake.scheduledDelays().at(-1)).toBe(INACTIVITY_LIMITS_MS.ai - MINUTE_MS);
    expect(fake.active()).toHaveLength(1);
  });

  it('a message just before the deadline postpones the close', async () => {
    const id = await open('ai', ago(INACTIVITY_LIMITS_MS.ai - 10 * SECOND_MS));
    const { fake, sweeper } = await sweepOnce();
    currentTime = new Date(NOW.getTime() + 9 * SECOND_MS);
    await sharedDb()
      .update(conversations)
      .set({ lastMessageAt: currentTime })
      .where(eq(conversations.id, id));
    currentTime = new Date(NOW.getTime() + INACTIVITY_SWEEP.minDelayMs);
    fake.fire();
    await sweeper.idle();
    expect(await rowOf(id)).toMatchObject({ status: 'ai' });
    expect(fake.active()).toHaveLength(1);
  });

  it('a conversation that changed status between selection and close is skipped', async () => {
    const id = await open('assigned', ago(2 * 60 * MINUTE_MS + SECOND_MS));
    const due = await findDueConversations(sharedDb(), NOW, INACTIVITY_SWEEP.batchSize);
    expect(due).toEqual([{ id, organizationId }]);
    await sharedDb()
      .update(conversations)
      .set({ status: 'waiting', lastMessageAt: NOW })
      .where(eq(conversations.id, id));
    const locked = await sharedDb().transaction((tx) =>
      lockDueConversation(tx, organizationId, id, NOW),
    );
    expect(locked).toBeUndefined();
  });

  it(
    'more than 100 due conversations close over several batches',
    async () => {
      const total = INACTIVITY_SWEEP.batchSize + 20;
      const ids = await Promise.all(
        Array.from({ length: total }, () => open('ai', ago(INACTIVITY_LIMITS_MS.ai + MINUTE_MS))),
      );
      await sweepOnce();
      const rows = await Promise.all(ids.map(rowOf));
      expect(rows.filter((row) => row.status === 'closed')).toHaveLength(total);
    },
    PGLITE_TIMEOUT_MS,
  );

  it('RN-16 the next visitor message after an inactivity close opens a new conversation', async () => {
    const id = await open('ai', ago(INACTIVITY_LIMITS_MS.ai));
    const { visitorId } = await rowOf(id);
    await sweepOnce();
    const service = createConversationsService({ clock: () => NOW });
    expect(await service.findOpen(sharedDb(), organizationId, visitorId)).toBeUndefined();
    const created = await service.create(sharedDb(), organizationId, { visitorId, locale: 'en' });
    expect(created).toMatchObject({ status: 'ai' });
    expect(created.id).not.toBe(id);
  });

  it('stopping the sweeper cancels the pending run', async () => {
    await open('ai', ago(MINUTE_MS));
    const { fake, sweeper } = await sweepOnce();
    expect(fake.active()).toHaveLength(1);
    await sweeper.stop();
    expect(fake.active()).toHaveLength(0);
  });
});
