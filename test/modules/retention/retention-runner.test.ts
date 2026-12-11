import { eq, inArray } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import { DAY_MS } from '../../../src/config/retention.js';
import {
  citations,
  conversations,
  messages,
  organizations,
  unansweredQuestions,
  visitors,
  type Plan,
} from '../../../src/database/schema/index.js';
import {
  createRetentionRunner,
  type RetentionRunnerDeps,
} from '../../../src/modules/retention/retention-runner.js';
import type {
  RetentionStep,
  RetentionSummary,
} from '../../../src/modules/retention/retention-step.js';
import { buildOrganization } from '../../helpers/identity-rows.js';
import { createInProcessLock } from '../../helpers/retention-lock.js';
import { captureLines } from '../../helpers/log-capture.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';
import {
  buildCitation,
  buildConversation,
  buildMessage,
  buildUnansweredQuestion,
  buildVisitor,
} from '../../helpers/widget-rows.js';

const NOW = new Date('2026-12-11T12:00:00.000Z');

const daysAgo = (days: number, extraMs = 0): Date =>
  new Date(NOW.getTime() - days * DAY_MS - extraMs);

const silentLogger = createLogger({ level: 'silent' });

type Db = Awaited<ReturnType<typeof createTestDb>>['db'];

const useDatabase = () => {
  const holder: { db?: Db; close?: () => Promise<void> } = {};
  beforeAll(async () => {
    const testDb = await createTestDb();
    holder.db = testDb.db;
    holder.close = testDb.close;
  }, PGLITE_TIMEOUT_MS);
  afterAll(async () => {
    await holder.close?.();
  });
  return () => {
    if (holder.db === undefined) {
      throw new Error('database is not open');
    }
    return holder.db;
  };
};

const seedOrganization = async (
  db: Db,
  overrides: Parameters<typeof buildOrganization>[0] = {},
) => {
  const organization = buildOrganization(overrides);
  await db.insert(organizations).values(organization);
  return organization.id;
};

interface SeededConversation {
  id: string;
  visitorId: string;
  messageId: string;
}

const seedConversation = async (
  db: Db,
  organizationId: string,
  lastMessageAt: Date,
  visitorOverrides: Parameters<typeof buildVisitor>[1] = {},
): Promise<SeededConversation> => {
  const visitor = buildVisitor(organizationId, { lastSeenAt: lastMessageAt, ...visitorOverrides });
  await db.insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id, {
    status: 'closed',
    lastMessageAt,
  });
  await db.insert(conversations).values(conversation);
  const message = buildMessage(organizationId, conversation.id);
  await db.insert(messages).values(message);
  await db.insert(citations).values(buildCitation(organizationId, message.id));
  await db.insert(unansweredQuestions).values(buildUnansweredQuestion(organizationId, message.id));
  return { id: conversation.id, visitorId: visitor.id, messageId: message.id };
};

const conversationsLeft = async (db: Db, ids: string[]): Promise<string[]> =>
  (
    await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(inArray(conversations.id, ids))
  ).map((row) => row.id);

const visitorsLeft = async (db: Db, ids: string[]): Promise<string[]> =>
  (await db.select({ id: visitors.id }).from(visitors).where(inArray(visitors.id, ids))).map(
    (row) => row.id,
  );

const buildRunner = (
  db: Db,
  mode: RetentionRunnerDeps['mode'],
  overrides: Partial<RetentionRunnerDeps> = {},
) =>
  createRetentionRunner({
    db,
    clock: () => NOW,
    logger: silentLogger,
    mode,
    lock: createInProcessLock(),
    ...overrides,
  });

describe('retention runner conversations and visitors', () => {
  const database = useDatabase();

  it('RN-24 a free organization loses conversations whose last message is older than 30 days with their messages, citations and unanswered questions', async () => {
    const db = database();
    const organizationId = await seedOrganization(db, { plan: 'free' });
    const old = await seedConversation(db, organizationId, daysAgo(31));
    const recent = await seedConversation(db, organizationId, daysAgo(29));

    await buildRunner(db, 'enforce').run();

    expect(await conversationsLeft(db, [old.id, recent.id])).toEqual([recent.id]);
    expect(await db.select().from(messages).where(eq(messages.conversationId, old.id))).toEqual([]);
    expect(await db.select().from(citations).where(eq(citations.messageId, old.messageId))).toEqual(
      [],
    );
    expect(
      await db
        .select()
        .from(unansweredQuestions)
        .where(eq(unansweredQuestions.messageId, old.messageId)),
    ).toEqual([]);
    expect(
      await db.select().from(messages).where(eq(messages.conversationId, recent.id)),
    ).toHaveLength(1);
  });

  it('RN-24 a pro organization keeps conversations up to 365 days', async () => {
    const db = database();
    const organizationId = await seedOrganization(db, { plan: 'pro' });
    const kept = await seedConversation(db, organizationId, daysAgo(300));
    const gone = await seedConversation(db, organizationId, daysAgo(366));

    await buildRunner(db, 'enforce').run();

    expect(await conversationsLeft(db, [kept.id, gone.id])).toEqual([kept.id]);
  });

  it('RN-23 a downgraded organization keeps the pro window until retention_grace_until and the free window afterwards', async () => {
    const db = database();
    const inGrace = await seedOrganization(db, {
      plan: 'free',
      retentionGraceUntil: new Date(NOW.getTime() + DAY_MS),
    });
    const graceOver = await seedOrganization(db, {
      plan: 'free',
      retentionGraceUntil: new Date(NOW.getTime() - DAY_MS),
    });
    const keptInGrace = await seedConversation(db, inGrace, daysAgo(100));
    const goneAfterGrace = await seedConversation(db, graceOver, daysAgo(100));

    await buildRunner(db, 'enforce').run();

    expect(await conversationsLeft(db, [keptInGrace.id, goneAfterGrace.id])).toEqual([
      keptInGrace.id,
    ]);
  });

  it('RN-24 a conversation exactly at the cutoff is kept', async () => {
    const db = database();
    const organizationId = await seedOrganization(db);
    const atCutoff = await seedConversation(db, organizationId, daysAgo(30));
    const pastCutoff = await seedConversation(db, organizationId, daysAgo(30, 1));

    await buildRunner(db, 'enforce').run();

    expect(await conversationsLeft(db, [atCutoff.id, pastCutoff.id])).toEqual([atCutoff.id]);
  });

  it('RN-24 soft-deleted organizations are skipped', async () => {
    const db = database();
    const organizationId = await seedOrganization(db, { deletedAt: daysAgo(0) });
    const old = await seedConversation(db, organizationId, daysAgo(90));

    await buildRunner(db, 'enforce').run();

    expect(await conversationsLeft(db, [old.id])).toEqual([old.id]);
  });

  it('PRIV-05 visitors without conversations are deleted 30 days after their last visit and visitors with a conversation are kept', async () => {
    const db = database();
    const organizationId = await seedOrganization(db, { plan: 'pro' });
    const stale = buildVisitor(organizationId, { lastSeenAt: daysAgo(31) });
    const fresh = buildVisitor(organizationId, { lastSeenAt: daysAgo(29) });
    const atCutoff = buildVisitor(organizationId, { lastSeenAt: daysAgo(30) });
    await db.insert(visitors).values([stale, fresh, atCutoff]);
    const withConversation = await seedConversation(db, organizationId, daysAgo(100));

    await buildRunner(db, 'enforce').run();

    expect(
      (
        await visitorsLeft(db, [stale.id, fresh.id, atCutoff.id, withConversation.visitorId])
      ).sort(),
    ).toEqual([fresh.id, atCutoff.id, withConversation.visitorId].sort());
  });

  it('PRIV-05 the visitor of an expired conversation goes with it when it was not seen for 30 days', async () => {
    const db = database();
    const organizationId = await seedOrganization(db, { plan: 'free' });
    const expired = await seedConversation(db, organizationId, daysAgo(45));

    await buildRunner(db, 'enforce').run();

    expect(await conversationsLeft(db, [expired.id])).toEqual([]);
    expect(await visitorsLeft(db, [expired.visitorId])).toEqual([]);
  });

  it("RN-01 retention of one organization never deletes another organization's rows", async () => {
    const db = database();
    const freeOrganization = await seedOrganization(db, { plan: 'free' });
    const proOrganization = await seedOrganization(db, { plan: 'pro' });
    const freeOld = await seedConversation(db, freeOrganization, daysAgo(60));
    const proSameAge = await seedConversation(db, proOrganization, daysAgo(60));

    await buildRunner(db, 'enforce').run();

    expect(await conversationsLeft(db, [freeOld.id, proSameAge.id])).toEqual([proSameAge.id]);
    expect(await visitorsLeft(db, [proSameAge.visitorId])).toEqual([proSameAge.visitorId]);
  });

  it('PRIV-05 dry-run deletes nothing and reports the count of what enforce would delete', async () => {
    const db = database();
    const organizationId = await seedOrganization(db, { plan: 'free' });
    const old = await seedConversation(db, organizationId, daysAgo(60));

    const summary = await buildRunner(db, 'dry-run').run();

    expect(await conversationsLeft(db, [old.id])).toEqual([old.id]);
    expect(summary).toMatchObject({ mode: 'dry-run', finished: true });
    expect(summary?.counts['conversations']).toBeGreaterThanOrEqual(1);
  });

  it('PRIV-05 the summary goes to the sink with the run times, mode, finished flag and counts', async () => {
    const db = database();
    const received: RetentionSummary[] = [];

    await buildRunner(db, 'dry-run', { summary: { set: (value) => received.push(value) } }).run();

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      startedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
      mode: 'dry-run',
      finished: true,
    });
    expect(Object.keys(received[0]?.counts ?? {})).toEqual(['conversations', 'visitors']);
  });

  it('the time budget stops new batches, records finished false, and the next run continues', async () => {
    const db = database();
    const organizationId = await seedOrganization(db, { plan: 'free' });
    const old = await seedConversation(db, organizationId, daysAgo(60));

    const stopped = await buildRunner(db, 'enforce', { budgetMs: 0 }).run();

    expect(stopped).toMatchObject({ finished: false, counts: {} });
    expect(await conversationsLeft(db, [old.id])).toEqual([old.id]);

    const resumed = await buildRunner(db, 'enforce').run();

    expect(resumed?.finished).toBe(true);
    expect(await conversationsLeft(db, [old.id])).toEqual([]);
  });

  it('a second concurrent run ends at once while the first holds the lock', async () => {
    const db = database();
    const lock = createInProcessLock();
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    let signalStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const blocking: RetentionStep = {
      name: 'blocking',
      run: async () => {
        signalStarted();
        await gate;
        return { count: 0, finished: true };
      },
    };

    const first = buildRunner(db, 'enforce', { lock, steps: [blocking] }).run();
    await started;
    const second = await buildRunner(db, 'enforce', { lock, steps: [blocking] }).run();
    openGate();

    expect(second).toBeUndefined();
    expect((await first)?.finished).toBe(true);
    expect(await buildRunner(db, 'enforce', { lock, steps: [blocking] }).run()).toBeDefined();
  });

  it('a failing step is logged by name and the run moves on to the next step', async () => {
    const db = database();
    const { destination, raw } = captureLines();
    const failing: RetentionStep = {
      name: 'failing',
      run: () => Promise.reject(new TypeError('boom with a secret detail')),
    };
    const next: RetentionStep = {
      name: 'next',
      run: () => Promise.resolve({ count: 4, finished: true }),
    };

    const summary = await buildRunner(db, 'enforce', {
      logger: createLogger({ level: 'info', destination }),
      steps: [failing, next],
    }).run();

    expect(summary).toMatchObject({ finished: false, counts: { next: 4 } });
    expect(raw()).toContain('retention.step.failed');
    expect(raw()).toContain('"step":"failing"');
    expect(raw()).not.toContain('secret detail');
  });

  it('SEG-18 retention logs carry counts and organization ids only', async () => {
    const db = database();
    const { destination, raw } = captureLines();
    const organizationId = await seedOrganization(db, { plan: 'free' });
    await seedConversation(db, organizationId, daysAgo(60), {
      name: 'Private Visitor Name',
      email: 'private.visitor@example.com',
      consentAt: daysAgo(60),
    });

    await buildRunner(db, 'enforce', {
      logger: createLogger({ level: 'info', destination }),
    }).run();

    const lines = raw()
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const stepLine = lines.find(
      (line) => line['msg'] === 'retention.step' && line['organizationId'] === organizationId,
    );
    expect(stepLine).toMatchObject({ mode: 'enforce', organizationId });
    expect(raw()).not.toContain('private.visitor@example.com');
    expect(raw()).not.toContain('Private Visitor Name');
    expect(raw()).not.toContain('How long is delivery');
    for (const line of lines.filter((entry) => entry['msg'] === 'retention.step')) {
      expect(Object.keys(line).sort()).toEqual(
        [
          'count',
          'hostname',
          'level',
          'mode',
          'msg',
          'organizationId',
          'pid',
          'step',
          'time',
        ].sort(),
      );
    }
  });
});

describe('retention runner modes on random data', () => {
  const database = useDatabase();

  const fixture = fc.record({
    plan: fc.constantFrom<Plan>('free', 'pro'),
    visitors: fc.array(
      fc.record({
        seenDaysAgo: fc.integer({ min: 0, max: 400 }),
        conversationDaysAgo: fc.array(fc.integer({ min: 0, max: 400 }), { maxLength: 2 }),
      }),
      { maxLength: 5 },
    ),
  });

  it('PRIV-05 dry-run counts equal what enforce deletes on the same data', async () => {
    const db = database();
    await fc.assert(
      fc.asyncProperty(fixture, async ({ plan, visitors: visitorFixtures }) => {
        const organizationId = await seedOrganization(db, { plan });
        for (const { seenDaysAgo, conversationDaysAgo } of visitorFixtures) {
          const visitor = buildVisitor(organizationId, { lastSeenAt: daysAgo(seenDaysAgo) });
          await db.insert(visitors).values(visitor);
          for (const age of conversationDaysAgo) {
            await db.insert(conversations).values(
              buildConversation(organizationId, visitor.id, {
                status: 'closed',
                lastMessageAt: daysAgo(age),
              }),
            );
          }
        }

        const dryRun = await buildRunner(db, 'dry-run').run();
        const enforced = await buildRunner(db, 'enforce').run();

        expect(dryRun?.counts).toEqual(enforced?.counts);
      }),
      { numRuns: 12 },
    );
  }, 120_000);
});
