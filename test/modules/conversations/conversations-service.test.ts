import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  conversations,
  memberships,
  messages,
  organizations,
  users,
  visitors,
  type ConversationStatus,
} from '../../../src/database/schema/index.js';
import type { Database } from '../../../src/database/client.js';
import { createConversationsService } from '../../../src/modules/conversations/conversations.service.js';
import { buildMembership, buildOrganization, buildUser } from '../../helpers/identity-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';
import { buildConversation, buildVisitor } from '../../helpers/widget-rows.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');

const service = createConversationsService({ clock: () => NOW });

describe('conversations service on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  let db: Database;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const testDb = await createTestDb();
    db = testDb.db;
    close = testDb.close;
  }, PGLITE_TIMEOUT_MS);

  afterAll(async () => {
    await close();
  }, PGLITE_TIMEOUT_MS);

  const seedOrganization = async () => {
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);
    const visitor = buildVisitor(organization.id);
    await db.insert(visitors).values(visitor);
    return { organizationId: organization.id, visitorId: visitor.id };
  };

  const seedConversation = async (status: ConversationStatus = 'ai') => {
    const { organizationId, visitorId } = await seedOrganization();
    const conversation = buildConversation(organizationId, visitorId, { status });
    await db.insert(conversations).values(conversation);
    return { organizationId, visitorId, conversationId: conversation.id };
  };

  const seedMembership = async (organizationId: string) => {
    const user = buildUser();
    await db.insert(users).values(user);
    const membership = buildMembership(organizationId, user.id, 'agent');
    await db.insert(memberships).values(membership);
    return membership.id;
  };

  const readConversation = async (conversationId: string) => {
    const [row] = await db.select().from(conversations).where(eq(conversations.id, conversationId));
    return row;
  };

  it('RN-16 createForVisitor opens an ai conversation with the visitor locale and page', async () => {
    const { organizationId, visitorId } = await seedOrganization();

    const created = await service.create(db, organizationId, {
      visitorId,
      locale: 'pt',
      pageUrl: 'https://customer.example/pricing',
    });

    expect(created).toMatchObject({
      organizationId,
      visitorId,
      status: 'ai',
      locale: 'pt',
      pageUrl: 'https://customer.example/pricing',
      lastMessageAt: NOW,
      closedAt: null,
    });
  });

  it('RN-16 findOpenForVisitor returns the non-closed conversation of the visitor only', async () => {
    const { organizationId, visitorId } = await seedOrganization();
    const other = await seedOrganization();
    expect(await service.findOpen(db, organizationId, visitorId)).toBeUndefined();

    const created = await service.create(db, organizationId, { visitorId, locale: 'en' });

    expect(await service.findOpen(db, organizationId, visitorId)).toMatchObject({ id: created.id });
    expect(await service.findOpen(db, other.organizationId, visitorId)).toBeUndefined();
    expect(await service.findOpen(db, organizationId, other.visitorId)).toBeUndefined();
  });

  it('RN-16 a closed conversation is no longer found and a new one can be created', async () => {
    const { organizationId, visitorId, conversationId } = await seedConversation();

    await service.transition(db, {
      organizationId,
      conversationId,
      from: 'ai',
      to: 'closed',
      closedBy: 'visitor',
      handoffEnabled: true,
    });

    expect(await service.findOpen(db, organizationId, visitorId)).toBeUndefined();
    const next = await service.create(db, organizationId, { visitorId, locale: 'en' });
    expect(next.id).not.toBe(conversationId);
    expect(await service.findOpen(db, organizationId, visitorId)).toMatchObject({ id: next.id });
  });

  it('RN-14 ai to waiting sets handoff_reason and handoff_at', async () => {
    const { organizationId, conversationId } = await seedConversation();

    const row = await service.transition(db, {
      organizationId,
      conversationId,
      from: 'ai',
      to: 'waiting',
      reason: 'two_fallbacks',
      handoffEnabled: true,
    });

    expect(row).toMatchObject({
      status: 'waiting',
      handoffReason: 'two_fallbacks',
      handoffAt: NOW,
    });
    expect(await readConversation(conversationId)).toMatchObject({
      status: 'waiting',
      handoffReason: 'two_fallbacks',
      handoffAt: NOW,
    });
  });

  it('RF-AI-09 ai to waiting is refused when handoff is disabled and nothing changes', async () => {
    const { organizationId, conversationId } = await seedConversation();

    await expect(
      service.transition(db, {
        organizationId,
        conversationId,
        from: 'ai',
        to: 'waiting',
        reason: 'visitor_request',
        handoffEnabled: false,
      }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_TRANSITION' });

    expect(await readConversation(conversationId)).toMatchObject({
      status: 'ai',
      handoffReason: null,
      handoffAt: null,
    });
  });

  it('RN-14 closing sets closed_at and closed_by', async () => {
    const { organizationId, conversationId } = await seedConversation();

    const row = await service.transition(db, {
      organizationId,
      conversationId,
      from: 'ai',
      to: 'closed',
      closedBy: 'visitor',
      handoffEnabled: true,
    });

    expect(row).toMatchObject({ status: 'closed', closedAt: NOW, closedBy: 'visitor' });
    expect(await readConversation(conversationId)).toMatchObject({
      status: 'closed',
      closedAt: NOW,
      closedBy: 'visitor',
    });
  });

  it('RN-14 waiting to assigned records the agent and assigned_at, and assigned to ai clears them', async () => {
    const { organizationId, conversationId } = await seedConversation('waiting');
    const assignedTo = await seedMembership(organizationId);

    const assigned = await service.transition(db, {
      organizationId,
      conversationId,
      from: 'waiting',
      to: 'assigned',
      assignedTo,
      handoffEnabled: true,
    });
    expect(assigned).toMatchObject({ status: 'assigned', assignedTo, assignedAt: NOW });

    const released = await service.transition(db, {
      organizationId,
      conversationId,
      from: 'assigned',
      to: 'ai',
      handoffEnabled: true,
    });
    expect(released).toMatchObject({ status: 'ai', assignedTo: null, assignedAt: null });
  });

  it('RN-14 assigned to waiting returns the conversation to the queue without an agent', async () => {
    const { organizationId, conversationId } = await seedConversation('waiting');
    const assignedTo = await seedMembership(organizationId);
    await service.transition(db, {
      organizationId,
      conversationId,
      from: 'waiting',
      to: 'assigned',
      assignedTo,
      handoffEnabled: false,
    });

    const row = await service.transition(db, {
      organizationId,
      conversationId,
      from: 'assigned',
      to: 'waiting',
      handoffEnabled: false,
    });

    expect(row).toMatchObject({ status: 'waiting', assignedTo: null, assignedAt: null });
  });

  it('RN-14 a transition from a status the conversation no longer has answers INVALID_TRANSITION', async () => {
    const { organizationId, conversationId } = await seedConversation('waiting');

    await expect(
      service.transition(db, {
        organizationId,
        conversationId,
        from: 'ai',
        to: 'closed',
        closedBy: 'system',
        handoffEnabled: true,
      }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_TRANSITION' });

    expect(await readConversation(conversationId)).toMatchObject({
      status: 'waiting',
      closedAt: null,
      closedBy: null,
    });
  });

  it('RN-14 two concurrent transitions from the same status: only one wins', async () => {
    const { organizationId, conversationId } = await seedConversation('waiting');
    const assignedTo = await seedMembership(organizationId);

    const outcomes = await Promise.allSettled([
      service.transition(db, {
        organizationId,
        conversationId,
        from: 'waiting',
        to: 'assigned',
        assignedTo,
        handoffEnabled: true,
      }),
      service.transition(db, {
        organizationId,
        conversationId,
        from: 'waiting',
        to: 'closed',
        closedBy: 'visitor',
        handoffEnabled: true,
      }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.filter((outcome) => outcome.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ reason: { status: 400, code: 'INVALID_TRANSITION' } });
  });

  it('RN-01 a transition scoped to another organization changes nothing', async () => {
    const { conversationId } = await seedConversation();
    const other = await seedOrganization();

    await expect(
      service.transition(db, {
        organizationId: other.organizationId,
        conversationId,
        from: 'ai',
        to: 'closed',
        closedBy: 'system',
        handoffEnabled: true,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

    expect(await readConversation(conversationId)).toMatchObject({ status: 'ai' });
  });

  it('RN-16 a closed conversation is never reopened', async () => {
    const { organizationId, conversationId } = await seedConversation();
    const assignedTo = await seedMembership(organizationId);
    await service.transition(db, {
      organizationId,
      conversationId,
      from: 'ai',
      to: 'closed',
      closedBy: 'system',
      handoffEnabled: true,
    });

    const attempts = [
      service.transition(db, {
        organizationId,
        conversationId,
        from: 'closed',
        to: 'ai',
        handoffEnabled: true,
      }),
      service.transition(db, {
        organizationId,
        conversationId,
        from: 'closed',
        to: 'waiting',
        handoffEnabled: true,
      }),
      service.transition(db, {
        organizationId,
        conversationId,
        from: 'closed',
        to: 'assigned',
        assignedTo,
        handoffEnabled: true,
      }),
    ];

    for (const attempt of attempts) {
      await expect(attempt).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    }
    expect(await readConversation(conversationId)).toMatchObject({ status: 'closed' });
  });

  it.each(['handoff_requested', 'closed_by_visitor'] as const)(
    'the system message %s stores its key as the content',
    async (key) => {
      const { organizationId, conversationId } = await seedConversation();

      const message = await service.recordSystemMessage(db, organizationId, conversationId, key);

      expect(message).toMatchObject({
        organizationId,
        conversationId,
        authorType: 'system',
        content: key,
        status: 'final',
        isInternalNote: false,
        createdAt: NOW,
      });
      const [stored] = await db.select().from(messages).where(eq(messages.id, message.id));
      expect(stored).toMatchObject({ authorType: 'system', content: key });
    },
  );

  describe('first times', () => {
    const FIRST = new Date('2026-06-01T12:00:00.000Z');
    const LATER = new Date('2026-06-01T13:00:00.000Z');
    const LATEST = new Date('2026-06-01T14:00:00.000Z');
    let current = FIRST;
    const timedService = createConversationsService({ clock: () => current });

    const move = async (
      organizationId: string,
      conversationId: string,
      from: ConversationStatus,
      target: { to: 'ai' } | { to: 'waiting' } | { to: 'assigned'; assignedTo: string },
      at: Date,
    ) => {
      current = at;
      return timedService.transition(db, {
        organizationId,
        conversationId,
        from,
        handoffEnabled: true,
        ...target,
      });
    };

    it('RF-DASH-01 the first handoff time survives release, return to AI and a second handoff', async () => {
      const { organizationId, conversationId } = await seedConversation();
      const assignedTo = await seedMembership(organizationId);

      await move(organizationId, conversationId, 'ai', { to: 'waiting' }, FIRST);
      await move(organizationId, conversationId, 'waiting', { to: 'assigned', assignedTo }, FIRST);
      await move(organizationId, conversationId, 'assigned', { to: 'waiting' }, LATER);
      expect(await readConversation(conversationId)).toMatchObject({
        handoffAt: LATER,
        firstHandoffAt: FIRST,
      });

      await move(organizationId, conversationId, 'waiting', { to: 'assigned', assignedTo }, LATER);
      await move(organizationId, conversationId, 'assigned', { to: 'ai' }, LATER);
      await move(organizationId, conversationId, 'ai', { to: 'waiting' }, LATEST);
      expect(await readConversation(conversationId)).toMatchObject({
        handoffAt: LATEST,
        firstHandoffAt: FIRST,
      });
    });

    it('RF-DASH-01 the first claim time survives release and a second claim', async () => {
      const { organizationId, conversationId } = await seedConversation('waiting');
      const assignedTo = await seedMembership(organizationId);

      await move(organizationId, conversationId, 'waiting', { to: 'assigned', assignedTo }, FIRST);
      await move(organizationId, conversationId, 'assigned', { to: 'waiting' }, LATER);
      await move(organizationId, conversationId, 'waiting', { to: 'assigned', assignedTo }, LATEST);

      expect(await readConversation(conversationId)).toMatchObject({
        assignedAt: LATEST,
        firstAssignedAt: FIRST,
      });
    });
  });
});
