import { eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ACCOUNT_EMAIL } from '../../src/config/demo.js';
import { createLogger } from '../../src/config/logger.js';
import {
  citations,
  conversations,
  documents,
  memberships,
  messages,
  recoveryCodes,
  unansweredQuestions,
  users,
  visitors,
} from '../../src/database/schema/index.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { isVisitorToken } from '../../src/lib/tokens.js';
import { MemoryStorage } from '../../src/storage/index.js';
import { seedDemoOrganization, type SeedDeps } from '../../scripts/seed.js';
import { sharedDb } from '../fixtures/app.js';
import { captureLines } from '../helpers/log-capture.js';
import { recordingHasher } from '../helpers/recording-hasher.js';
import { only } from '../helpers/rows.js';
import { PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const SEED_TIMEOUT_MS = 120_000;
const DAY_MS = 86_400_000;
const SAMPLE_COUNT = 24;

const { hasher, passwords } = recordingHasher();
const lines = captureLines();
const seededAt = new Date();
let organizationId = '';
let deps: SeedDeps;

const conversationRows = () =>
  sharedDb().select().from(conversations).where(eq(conversations.organizationId, organizationId));

const messageRows = () =>
  sharedDb().select().from(messages).where(eq(messages.organizationId, organizationId));

beforeAll(async () => {
  deps = {
    db: sharedDb(),
    storage: new MemoryStorage(),
    llm: new FakeLlmProvider(),
    logger: createLogger({ level: 'info', destination: lines.destination }),
    passwordHasher: hasher,
    embedDailyLimit: 100_000,
    webOrigin: 'http://localhost:3000',
    slug: 'demo-sample-conversations',
    clock: () => seededAt,
  };
  organizationId = (await seedDemoOrganization(deps)).organizationId;
}, SEED_TIMEOUT_MS);

describe('demo account and sample conversations in the seed', () => {
  it('RF-UI-06 the seed creates the demo user as an agent of the demo organization with display name Alex', async () => {
    const user = only(
      await sharedDb().select().from(users).where(eq(users.email, DEMO_ACCOUNT_EMAIL)),
    );
    const membership = only(
      await sharedDb().select().from(memberships).where(eq(memberships.userId, user.id)),
    );

    expect(user.isDemo).toBe(true);
    expect(membership).toMatchObject({ organizationId, role: 'agent', displayName: 'Alex' });
  });

  it('SEG-18 the demo password is never printed and no recovery code exists', async () => {
    const user = only(
      await sharedDb().select().from(users).where(eq(users.email, DEMO_ACCOUNT_EMAIL)),
    );

    expect(lines.raw()).toContain(DEMO_ACCOUNT_EMAIL);
    for (const password of passwords) {
      expect(lines.raw()).not.toContain(password);
    }
    expect(
      await sharedDb().select().from(recoveryCodes).where(eq(recoveryCodes.userId, user.id)),
    ).toHaveLength(0);
  });

  it('RF-UI-06 the sample conversations cover every status, ratings, unanswered questions and agent messages', async () => {
    const rows = await conversationRows();
    const written = await messageRows();

    expect(rows).toHaveLength(SAMPLE_COUNT);
    expect(rows.filter(({ status }) => status === 'closed')).toHaveLength(21);
    expect(rows.filter(({ status }) => status === 'waiting')).toHaveLength(2);
    expect(rows.filter(({ status }) => status === 'ai')).toHaveLength(1);
    expect(written.some(({ feedback }) => feedback === 'helpful')).toBe(true);
    expect(written.some(({ feedback }) => feedback === 'not_helpful')).toBe(true);
    expect(written.some(({ authorType }) => authorType === 'agent')).toBe(true);
    expect(
      await sharedDb()
        .select()
        .from(unansweredQuestions)
        .where(eq(unansweredQuestions.organizationId, organizationId)),
    ).not.toHaveLength(0);
  });

  it('RF-UI-06 the handed off samples were claimed by Alex and carry the first handoff times', async () => {
    const user = only(
      await sharedDb().select().from(users).where(eq(users.email, DEMO_ACCOUNT_EMAIL)),
    );
    const alex = only(
      await sharedDb().select().from(memberships).where(eq(memberships.userId, user.id)),
    );
    const handedOff = (await conversationRows()).filter(({ assignedAt }) => assignedAt !== null);

    expect(handedOff).toHaveLength(5);
    for (const row of handedOff) {
      expect(row).toMatchObject({ assignedTo: alex.id, closedBy: 'agent', status: 'closed' });
      expect(row.firstAssignedAt).toEqual(row.assignedAt);
      expect(row.firstHandoffAt).toEqual(row.handoffAt);
    }
  });

  it('RF-UI-06 the first handoff and assignment times match each conversation status', async () => {
    const rows = await conversationRows();

    for (const row of rows.filter(({ status }) => status === 'waiting')) {
      expect(row.firstHandoffAt).toEqual(row.handoffAt);
      expect(row.firstHandoffAt).not.toBeNull();
      expect(row.firstAssignedAt).toBeNull();
    }
    for (const row of rows.filter(({ status }) => status === 'ai')) {
      expect(row.firstHandoffAt).toBeNull();
      expect(row.firstAssignedAt).toBeNull();
    }
    for (const row of rows.filter(({ closedBy }) => closedBy !== 'agent')) {
      expect(row.firstAssignedAt).toBeNull();
    }
  });

  it('RF-UI-06 the citations point at the seeded documents by id', async () => {
    const seeded = await sharedDb()
      .select({ id: documents.id, title: documents.title })
      .from(documents)
      .where(eq(documents.organizationId, organizationId));
    const rows = await sharedDb()
      .select()
      .from(citations)
      .where(eq(citations.organizationId, organizationId));

    expect(rows).toHaveLength(12);
    for (const row of rows) {
      expect(seeded).toContainEqual({ id: row.documentId, title: row.documentTitle });
    }
  });

  it('RF-UI-06 the timestamps fall within the last 30 days and the waiting samples within 24 hours', async () => {
    const rows = await conversationRows();

    for (const row of rows) {
      expect(row.createdAt.getTime()).toBeGreaterThan(seededAt.getTime() - 30 * DAY_MS);
      expect(row.lastMessageAt.getTime()).toBeLessThanOrEqual(seededAt.getTime());
    }
    for (const row of rows.filter(({ status }) => status === 'waiting')) {
      expect(row.createdAt.getTime()).toBeGreaterThan(seededAt.getTime() - DAY_MS);
      expect(row.createdAt.getTime()).toBeGreaterThan(seededAt.getTime() - 20 * 60_000);
    }
  });

  it('SEG-18 the sample visitors have no origin and tokens that do not authenticate', async () => {
    const ids = (await conversationRows()).map(({ visitorId }) => visitorId);
    const rows = await sharedDb().select().from(visitors).where(inArray(visitors.id, ids));

    expect(rows).toHaveLength(SAMPLE_COUNT);
    expect(new Set(rows.map(({ tokenHash }) => tokenHash)).size).toBe(SAMPLE_COUNT);
    for (const row of rows) {
      expect(row.lastOrigin).toBeNull();
      expect(isVisitorToken(row.tokenHash)).toBe(false);
    }
    expect(rows.filter(({ email }) => email !== null)).toHaveLength(1);
  });

  it(
    'RF-UI-06 a second seed run adds nothing',
    async () => {
      await seedDemoOrganization(deps);

      expect(await conversationRows()).toHaveLength(SAMPLE_COUNT);
      expect(
        await sharedDb()
          .select()
          .from(memberships)
          .where(eq(memberships.organizationId, organizationId)),
      ).toHaveLength(2);
    },
    PGLITE_TIMEOUT_MS + SEED_TIMEOUT_MS,
  );
});
