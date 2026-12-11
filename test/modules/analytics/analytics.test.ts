import { eq } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { organizations, type NewConversation } from '../../../src/database/schema/index.js';
import type { AnalyticsResponse } from '../../../src/modules/analytics/analytics.model.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount } from '../../helpers/auth.js';
import { insertConversation, insertMessage } from '../../helpers/inbox-rows.js';
import { addMember } from '../../helpers/staff-members.js';

const NOW = new Date('2026-06-15T12:00:00.000Z');

let app: Express;

beforeAll(() => {
  app = buildTestApp({ clock: () => NOW });
});

const iso = (value: string): Date => new Date(value);

const secondsAfter = (base: Date, seconds: number): Date =>
  new Date(base.getTime() + seconds * 1000);

const freshOrganization = async (timezone = 'UTC') => {
  const account = await createAccount(app);
  await sharedDb()
    .update(organizations)
    .set({ timezone })
    .where(eq(organizations.id, account.organizationId));
  return account;
};

const getAnalytics = (cookie: string, organizationId: string, query = '') =>
  request(app)
    .get(`/api/orgs/${organizationId}/analytics${query}`)
    .set('Origin', webOrigin)
    .set('Cookie', cookie);

const read = async (
  account: { cookie: string; organizationId: string },
  query = '?period=7d',
): Promise<AnalyticsResponse> =>
  (await getAnalytics(account.cookie, account.organizationId, query)).body as AnalyticsResponse;

const inWindow = (overrides: Partial<NewConversation> = {}): Partial<NewConversation> => ({
  createdAt: iso('2026-06-12T10:00:00.000Z'),
  ...overrides,
});

describe('dashboard conversation metrics', () => {
  it('RF-DASH-01 conversations counts only conversations created in the period', async () => {
    const account = await freshOrganization();
    const { organizationId } = account;
    await insertConversation(organizationId, { createdAt: iso('2026-06-08T23:59:59.000Z') });
    await insertConversation(organizationId, { createdAt: iso('2026-06-09T00:00:00.000Z') });
    await insertConversation(organizationId, { createdAt: iso('2026-06-15T23:59:59.000Z') });
    await insertConversation(organizationId, { createdAt: iso('2026-06-16T00:00:00.000Z') });

    const body = await read(account);

    expect(body).toMatchObject({
      period: '7d',
      timezone: 'UTC',
      from: '2026-06-09',
      to: '2026-06-15',
      generatedAt: NOW.toISOString(),
      totals: { conversations: 2 },
    });
    expect(body.conversationsByDay.find(({ date }) => date === '2026-06-09')?.count).toBe(1);
    expect(body.conversationsByDay.find(({ date }) => date === '2026-06-15')?.count).toBe(1);
  });

  it('RF-DASH-01 AI resolved is closed conversations that never entered the queue over closed conversations', async () => {
    const account = await freshOrganization();
    const { organizationId } = account;
    await insertConversation(organizationId, inWindow({ status: 'closed' }));
    await insertConversation(organizationId, inWindow({ status: 'closed' }));
    await insertConversation(
      organizationId,
      inWindow({ status: 'closed', firstHandoffAt: iso('2026-06-12T10:05:00.000Z') }),
    );
    await insertConversation(
      organizationId,
      inWindow({ status: 'closed', firstHandoffAt: iso('2026-06-12T10:06:00.000Z') }),
    );
    await insertConversation(organizationId, inWindow({ status: 'ai' }));

    const { totals } = await read(account);

    expect(totals).toMatchObject({ closed: 4, aiResolved: 2, aiResolvedRate: 0.5 });
  });

  it('RF-DASH-01 handoff rate counts conversations that entered the queue', async () => {
    const account = await freshOrganization();
    const { organizationId } = account;
    await insertConversation(
      organizationId,
      inWindow({ status: 'ai', firstHandoffAt: iso('2026-06-12T10:05:00.000Z') }),
    );
    await insertConversation(organizationId, inWindow({ status: 'ai' }));
    await insertConversation(organizationId, inWindow({ status: 'closed' }));
    await insertConversation(organizationId, inWindow({ status: 'ai' }));

    const { totals } = await read(account);

    expect(totals).toMatchObject({ conversations: 4, handedOff: 1, handoffRate: 0.25 });
  });

  it('RF-DASH-01 time to claim is the median of first claim minus first queue entry', async () => {
    const account = await freshOrganization();
    const { organizationId } = account;
    const queued = iso('2026-06-12T10:00:00.000Z');
    const waits = [10, 20, 30, 40];
    for (const wait of waits) {
      await insertConversation(
        organizationId,
        inWindow({
          status: 'assigned',
          firstHandoffAt: queued,
          firstAssignedAt: secondsAfter(queued, wait),
        }),
      );
    }
    await insertConversation(
      organizationId,
      inWindow({ status: 'waiting', firstHandoffAt: queued }),
    );

    const { totals } = await read(account);

    expect(totals).toMatchObject({ handedOff: 5, claimed: 4, medianTimeToClaimSeconds: 25 });
  });

  it('RF-DASH-01 time to claim uses the middle value with an odd count', async () => {
    const account = await freshOrganization();
    const { organizationId } = account;
    const queued = iso('2026-06-12T10:00:00.000Z');
    for (const wait of [5, 100, 15]) {
      await insertConversation(
        organizationId,
        inWindow({
          status: 'assigned',
          firstHandoffAt: queued,
          firstAssignedAt: secondsAfter(queued, wait),
        }),
      );
    }

    const { totals } = await read(account);

    expect(totals.medianTimeToClaimSeconds).toBe(15);
  });

  it('RF-DASH-01 first human reply ignores notes and messages before the claim', async () => {
    const account = await freshOrganization();
    const { organizationId } = account;
    const claimedAt = iso('2026-06-12T10:00:00.000Z');
    const replyDelays = [60, 120];
    for (const delay of replyDelays) {
      const conversationId = await insertConversation(
        organizationId,
        inWindow({
          status: 'assigned',
          firstHandoffAt: secondsAfter(claimedAt, -30),
          firstAssignedAt: claimedAt,
        }),
      );
      await insertMessage(organizationId, conversationId, {
        authorType: 'agent',
        createdAt: secondsAfter(claimedAt, -3),
      });
      await insertMessage(organizationId, conversationId, {
        authorType: 'agent',
        isInternalNote: true,
        createdAt: secondsAfter(claimedAt, 5),
      });
      await insertMessage(organizationId, conversationId, {
        authorType: 'agent',
        createdAt: secondsAfter(claimedAt, delay),
      });
      await insertMessage(organizationId, conversationId, {
        authorType: 'agent',
        createdAt: secondsAfter(claimedAt, delay + 300),
      });
    }
    await insertConversation(
      organizationId,
      inWindow({ status: 'assigned', firstAssignedAt: claimedAt }),
    );

    const { totals } = await read(account);

    expect(totals).toMatchObject({ replied: 2, medianFirstHumanReplySeconds: 90 });
  });

  it('RF-DASH-01 answer rating is helpful over rated AI answers', async () => {
    const account = await freshOrganization();
    const { organizationId } = account;
    const conversationId = await insertConversation(organizationId, inWindow());
    const outside = await insertConversation(organizationId, {
      createdAt: iso('2026-05-01T10:00:00.000Z'),
    });
    for (const feedback of ['helpful', 'helpful', 'not_helpful', null] as const) {
      await insertMessage(organizationId, conversationId, { authorType: 'ai', feedback });
    }
    await insertMessage(organizationId, conversationId, {
      authorType: 'visitor',
      feedback: 'not_helpful',
    });
    await insertMessage(organizationId, outside, { authorType: 'ai', feedback: 'not_helpful' });

    const { totals } = await read(account);

    expect(totals.helpful).toBe(2);
    expect(totals.notHelpful).toBe(1);
    expect(totals.helpfulRate).toBeCloseTo(2 / 3, 10);
  });

  it('RF-DASH-01 rates and medians are null with an empty denominator', async () => {
    const account = await freshOrganization();

    const { totals, conversationsByDay } = await read(account);

    expect(totals).toEqual({
      conversations: 0,
      closed: 0,
      aiResolved: 0,
      aiResolvedRate: null,
      handedOff: 0,
      handoffRate: null,
      claimed: 0,
      medianTimeToClaimSeconds: null,
      replied: 0,
      medianFirstHumanReplySeconds: null,
      helpful: 0,
      notHelpful: 0,
      helpfulRate: null,
    });
    expect(conversationsByDay).toHaveLength(7);
  });

  it('RNF-08 day buckets and the window follow the organization time zone', async () => {
    const account = await freshOrganization('America/Sao_Paulo');
    const { organizationId } = account;
    await insertConversation(organizationId, { createdAt: iso('2026-06-09T02:59:00.000Z') });
    await insertConversation(organizationId, { createdAt: iso('2026-06-10T02:30:00.000Z') });
    await insertConversation(organizationId, { createdAt: iso('2026-06-16T02:59:00.000Z') });
    await insertConversation(organizationId, { createdAt: iso('2026-06-16T03:00:00.000Z') });

    const body = await read(account);

    expect(body).toMatchObject({
      timezone: 'America/Sao_Paulo',
      from: '2026-06-09',
      to: '2026-06-15',
      totals: { conversations: 2 },
    });
    const counts = Object.fromEntries(
      body.conversationsByDay.map(({ date, count }) => [date, count]),
    );
    expect(counts['2026-06-09']).toBe(1);
    expect(counts['2026-06-10']).toBe(0);
    expect(counts['2026-06-15']).toBe(1);
  });

  it.each([
    ['7d', 7],
    ['30d', 30],
    ['90d', 90],
  ])('RF-DASH-01 the %s series has exactly %i zero-filled entries', async (period, days) => {
    const account = await freshOrganization();
    await insertConversation(account.organizationId, inWindow());

    const body = await read(account, `?period=${period}`);

    expect(body.conversationsByDay).toHaveLength(days);
    expect(body.conversationsByDay.at(-1)?.date).toBe('2026-06-15');
    expect(body.conversationsByDay.reduce((sum, { count }) => sum + count, 0)).toBe(1);
    expect(body.conversationsByDay.filter(({ count }) => count === 0)).toHaveLength(days - 1);
  });

  it('RF-DASH-01 the period defaults to 30 days', async () => {
    const account = await freshOrganization();

    const body = await read(account, '');

    expect(body).toMatchObject({ period: '30d', from: '2026-05-17', to: '2026-06-15' });
  });

  it('RF-DASH-01 an invalid period answers VALIDATION_FAILED', async () => {
    const account = await freshOrganization();

    const response = await getAnalytics(account.cookie, account.organizationId, '?period=14d');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it.each(['owner', 'admin', 'agent'] as const)(
    'SEG-02 every role reads the dashboard (%s)',
    async (role) => {
      const owner = await freshOrganization();
      const member = role === 'owner' ? owner : await addMember(app, owner.organizationId, role);

      const response = await getAnalytics(member.cookie, owner.organizationId);

      expect(response.status).toBe(200);
    },
  );

  it("RN-01 another organization's conversations never change the numbers", async () => {
    const mine = await freshOrganization();
    const other = await freshOrganization();
    await insertConversation(mine.organizationId, inWindow({ status: 'closed' }));
    const foreign = await insertConversation(
      other.organizationId,
      inWindow({
        status: 'closed',
        firstHandoffAt: iso('2026-06-12T10:00:00.000Z'),
        firstAssignedAt: iso('2026-06-12T10:00:30.000Z'),
      }),
    );
    await insertMessage(other.organizationId, foreign, { authorType: 'ai', feedback: 'helpful' });

    const own = await read(mine);
    const theirs = await read(other);

    expect(own.totals).toMatchObject({
      conversations: 1,
      handedOff: 0,
      claimed: 0,
      helpful: 0,
      medianTimeToClaimSeconds: null,
    });
    expect(theirs.totals).toMatchObject({ conversations: 1, handedOff: 1, helpful: 1 });
  });
});
