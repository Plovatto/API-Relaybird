import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import {
  documents,
  invites,
  organizations,
  usageCounters,
  webhookEndpoints,
} from '../../../src/database/schema/index.js';
import { buildTestApp, sharedDb } from '../../fixtures/app.js';
import { buildUsageCounter } from '../../helpers/assistant-rows.js';
import { createAccount, signUp } from '../../helpers/auth.js';
import { buildDocument } from '../../helpers/knowledge-rows.js';
import { addMember } from '../../helpers/staff-members.js';
import { buildWebhookEndpoint } from '../../helpers/webhook-rows.js';

const now = new Date('2026-05-10T12:00:00Z');

interface OverviewBody {
  usage: {
    aiReplies: unknown;
    members: unknown;
    documents: unknown;
  };
}

const billingOf = (app: ReturnType<typeof buildTestApp>, orgId: string, cookie: string) =>
  request(app).get(`/api/orgs/${orgId}/billing`).set('Cookie', cookie);

const withClock = () => buildTestApp({ clock: () => now });

const cleanups: string[] = [];

afterEach(async () => {
  await Promise.all(
    cleanups
      .splice(0)
      .map((id) =>
        sharedDb()
          .update(organizations)
          .set({ deletedAt: new Date() })
          .where(eq(organizations.id, id)),
      ),
  );
});

const ownerOf = async (app: ReturnType<typeof buildTestApp>) => {
  const owner = await signUp(app);
  cleanups.push(owner.body.organization.id);
  return { cookie: owner.cookie, orgId: owner.body.organization.id, userId: owner.body.user.id };
};

describe('GET /api/orgs/:orgId/billing', () => {
  it('RF-BIL-06 the owner sees the free plan, usage and both plans', async () => {
    const app = withClock();
    const owner = await ownerOf(app);
    const response = await billingOf(app, owner.orgId, owner.cookie);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      plan: 'free',
      billingConfigured: true,
      testMode: true,
      subscription: null,
      retentionNoticeUntil: null,
      usage: {
        aiReplies: { used: 0, limit: 100, period: '2026-05', level: 'ok' },
        documents: { used: 0, limit: 5 },
        members: { used: 1, limit: 2 },
        webhookEndpoints: { used: 0, limit: 1 },
      },
    });
    expect((response.body as { plans: unknown[] }).plans).toHaveLength(2);
  });

  it('RF-BIL-06 the first request of a new UTC month reads zero AI replies', async () => {
    const owner = await ownerOf(buildTestApp());
    await sharedDb()
      .insert(usageCounters)
      .values(buildUsageCounter(owner.orgId, { period: '2026-05', aiMessages: 80 }));
    const may = await billingOf(withClock(), owner.orgId, owner.cookie);
    expect((may.body as OverviewBody).usage.aiReplies).toMatchObject({
      used: 80,
      level: 'warning',
    });
    const june = await billingOf(
      buildTestApp({ clock: () => new Date('2026-06-01T00:00:00Z') }),
      owner.orgId,
      owner.cookie,
    );
    expect((june.body as OverviewBody).usage.aiReplies).toMatchObject({
      used: 0,
      period: '2026-06',
      level: 'ok',
    });
  });

  it('RN-06 members usage counts members plus pending invites', async () => {
    const app = withClock();
    const owner = await ownerOf(app);
    await addMember(app, owner.orgId, 'agent');
    await sharedDb()
      .insert(invites)
      .values([
        {
          id: crypto.randomUUID(),
          organizationId: owner.orgId,
          tokenHash: crypto.randomUUID(),
          role: 'agent',
          expiresAt: new Date('2026-05-20T00:00:00Z'),
        },
        {
          id: crypto.randomUUID(),
          organizationId: owner.orgId,
          tokenHash: crypto.randomUUID(),
          role: 'agent',
          expiresAt: new Date('2026-05-01T00:00:00Z'),
        },
      ]);
    const response = await billingOf(app, owner.orgId, owner.cookie);
    expect((response.body as OverviewBody).usage.members).toEqual({ used: 3, limit: 2 });
  });

  it('RF-BIL-06 documents, storage, chunks and endpoints match their tables', async () => {
    const app = withClock();
    const owner = await ownerOf(app);
    await sharedDb()
      .insert(documents)
      .values([
        buildDocument(owner.orgId, { sizeBytes: 1000, chunkCount: 3 }),
        buildDocument(owner.orgId, { sizeBytes: 500, chunkCount: 2 }),
      ]);
    await sharedDb().insert(webhookEndpoints).values(buildWebhookEndpoint(owner.orgId));
    const response = await billingOf(app, owner.orgId, owner.cookie);
    expect((response.body as OverviewBody).usage).toMatchObject({
      documents: { used: 2, limit: 5 },
      storageBytes: { used: 1500 },
      chunks: { used: 5 },
      webhookEndpoints: { used: 1, limit: 1 },
    });
  });

  it('RF-BIL-06 retentionNoticeUntil and the subscription come from the organization', async () => {
    const app = withClock();
    const owner = await ownerOf(app);
    await sharedDb()
      .update(organizations)
      .set({
        plan: 'pro',
        planStatus: 'past_due',
        pastDueSince: new Date('2026-05-08T00:00:00Z'),
        currentPeriodEnd: new Date('2026-06-01T00:00:00Z'),
        retentionGraceUntil: new Date('2026-06-10T00:00:00Z'),
      })
      .where(eq(organizations.id, owner.orgId));
    const response = await billingOf(app, owner.orgId, owner.cookie);
    expect(response.body).toMatchObject({
      plan: 'pro',
      retentionNoticeUntil: '2026-06-10T00:00:00.000Z',
      subscription: {
        status: 'past_due',
        cancelAtPeriodEnd: false,
        currentPeriodEnd: '2026-06-01T00:00:00.000Z',
        graceEndsAt: '2026-05-15T00:00:00.000Z',
      },
    });
  });

  it('SEG-02 agents get 403 FORBIDDEN', async () => {
    const app = withClock();
    const owner = await ownerOf(app);
    const agent = await createAccount(app, owner.orgId, 'agent');
    const response = await billingOf(app, owner.orgId, agent.cookie);
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
  });
});
