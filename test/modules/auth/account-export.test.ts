import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_EXPORT_AUDIT_EVENT_LIMIT } from '../../../src/config/account-export.js';
import { createLogger } from '../../../src/config/logger.js';
import {
  auditEvents,
  conversations,
  memberships,
  messages,
  organizations,
  recoveryCodes,
  sessions,
  visitors,
} from '../../../src/database/schema/index.js';
import { AccountExportSchema } from '../../../src/modules/auth/account-export.model.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp } from '../../helpers/auth.js';
import { buildAuditEvent } from '../../helpers/audit-rows.js';
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';
import { captureLines } from '../../helpers/log-capture.js';
import { only } from '../../helpers/rows.js';
import { buildConversation, buildMessage, buildVisitor } from '../../helpers/widget-rows.js';

const exportAccount = (app: ReturnType<typeof buildTestApp>, cookie?: string) => {
  const call = request(app).get('/api/me/export').set('Origin', webOrigin);
  return cookie === undefined ? call : call.set('Cookie', cookie);
};

const collectKeys = (value: unknown, keys: Set<string> = new Set()): Set<string> => {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      keys.add(key);
      collectKeys(child, keys);
    }
  }
  return keys;
};

const FORBIDDEN_KEYS = [
  'password',
  'passwordHash',
  'password_hash',
  'tokenHash',
  'token_hash',
  'codeHash',
  'code_hash',
  'metadata',
  'targetId',
  'content',
  'isDemo',
  'deletedAt',
];

const seedMessages = async (organizationId: string, membershipId: string, count: number) => {
  const db = sharedDb();
  const visitor = buildVisitor(organizationId);
  await db.insert(visitors).values(visitor);
  const conversation = buildConversation(organizationId, visitor.id);
  await db.insert(conversations).values(conversation);
  for (let index = 0; index < count; index += 1) {
    await db.insert(messages).values(
      buildMessage(organizationId, conversation.id, {
        authorType: 'agent',
        authorMembershipId: membershipId,
        content: 'secret-reply-marker-8841',
      }),
    );
  }
  await db.insert(messages).values(
    buildMessage(organizationId, conversation.id, {
      content: 'secret-visitor-marker-8841',
    }),
  );
};

describe('GET /api/me/export', () => {
  it('PRIV-04 the export lists the profile, memberships, sessions, recovery code counts, own audit events and message counts', async () => {
    const app = buildTestApp();
    const db = sharedDb();
    const { body, cookie } = await signUp(app);
    const organizationId = body.organization.id;
    const membership = only(
      await db.select().from(memberships).where(eq(memberships.userId, body.user.id)),
    );
    await db
      .insert(auditEvents)
      .values(buildAuditEvent(organizationId, { actorUserId: body.user.id, type: 'auth.login' }));
    await seedMessages(organizationId, membership.id, 3);

    const response = await exportAccount(app, cookie);

    expect(response.status).toBe(200);
    const parsed = AccountExportSchema.parse(response.body);
    expect(parsed).toMatchObject({
      format: 'relaybird-account-export',
      version: 1,
      user: { id: body.user.id, email: body.user.email, name: body.user.name },
      memberships: [{ organizationId, role: 'owner', organizationName: body.organization.name }],
      recoveryCodes: { total: body.recoveryCodes.length, used: 0 },
      auditEvents: [{ organizationId, type: 'auth.login' }],
      agentMessages: [{ organizationId, count: 3 }],
    });
    expect(parsed.sessions.filter((session) => session.current)).toHaveLength(1);
  });

  it('PRIV-04 the export never contains hashes, audit metadata, message content or another user data', async () => {
    const app = buildTestApp();
    const db = sharedDb();
    const mine = await signUp(app);
    const other = await signUp(app);
    const otherMembership = only(
      await db.select().from(memberships).where(eq(memberships.userId, other.body.user.id)),
    );
    await db.insert(auditEvents).values([
      buildAuditEvent(mine.body.organization.id, {
        actorUserId: mine.body.user.id,
        targetId: uuidv7(),
        metadata: { email: 'someone-else@example.com' },
      }),
      buildAuditEvent(other.body.organization.id, {
        actorUserId: other.body.user.id,
        metadata: { note: 'other-user-note' },
      }),
    ]);
    await seedMessages(other.body.organization.id, otherMembership.id, 2);
    await seedMessages(
      mine.body.organization.id,
      only(await db.select().from(memberships).where(eq(memberships.userId, mine.body.user.id))).id,
      1,
    );

    const response = await exportAccount(app, mine.cookie);

    const keys = collectKeys(response.body);
    for (const forbidden of FORBIDDEN_KEYS) expect(keys.has(forbidden)).toBe(false);
    const text = JSON.stringify(response.body);
    expect(text).not.toContain('secret-reply-marker-8841');
    expect(text).not.toContain('secret-visitor-marker-8841');
    expect(text).not.toContain('someone-else@example.com');
    expect(text).not.toContain('other-user-note');
    expect(text).not.toContain(other.body.user.id);
    expect(text).not.toContain(other.body.user.email);
    expect(text).not.toContain(other.body.organization.id);
    expect(response.body).toMatchObject({
      auditEvents: [{ organizationId: mine.body.organization.id }],
      agentMessages: [{ organizationId: mine.body.organization.id, count: 1 }],
    });
  });

  it('PRIV-04 a colleague in my organization leaves no counts or ids in my export', async () => {
    const app = buildTestApp();
    const db = sharedDb();
    const mine = await signUp(app);
    const colleague = await signUp(app);
    const colleagueMembership = buildMembership(
      mine.body.organization.id,
      colleague.body.user.id,
      'agent',
    );
    await db.insert(memberships).values(colleagueMembership);
    await db
      .insert(auditEvents)
      .values([
        buildAuditEvent(mine.body.organization.id, { actorUserId: colleague.body.user.id }),
        buildAuditEvent(mine.body.organization.id, { actorUserId: colleague.body.user.id }),
      ]);
    await seedMessages(mine.body.organization.id, colleagueMembership.id, 4);

    const response = await exportAccount(app, mine.cookie);

    expect(response.body).toMatchObject({ auditEvents: [], agentMessages: [] });
    const text = JSON.stringify(response.body);
    expect(text).not.toContain(colleague.body.user.id);
    expect(text).not.toContain(colleague.body.user.email);
    expect(text).not.toContain(colleagueMembership.id);
  });

  it('PRIV-04 audit events and message counts of soft-deleted organizations are left out', async () => {
    const app = buildTestApp();
    const db = sharedDb();
    const { body, cookie } = await signUp(app);
    const deleted = buildOrganization({ deletedAt: new Date() });
    const deletedMembership = buildMembership(deleted.id, body.user.id, 'agent');
    await db.insert(organizations).values(deleted);
    await db.insert(memberships).values(deletedMembership);
    await db.insert(auditEvents).values(buildAuditEvent(deleted.id, { actorUserId: body.user.id }));
    await seedMessages(deleted.id, deletedMembership.id, 2);

    const response = await exportAccount(app, cookie);

    expect(response.body).toMatchObject({ auditEvents: [], agentMessages: [] });
    expect(JSON.stringify(response.body)).not.toContain(deleted.id);
  });

  it('PRIV-04 revoked sessions and used recovery codes are reported', async () => {
    const app = buildTestApp();
    const db = sharedDb();
    const { body, cookie } = await signUp(app);
    const revokedAt = new Date('2026-02-01T00:00:00.000Z');
    const revokedId = uuidv7();
    await db.insert(sessions).values({
      id: revokedId,
      userId: body.user.id,
      tokenHash: `hash-${revokedId}`,
      expiresAt: new Date('2026-03-01T00:00:00.000Z'),
      revokedAt,
    });
    const [code] = await db
      .select()
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, body.user.id))
      .limit(1);
    await db
      .update(recoveryCodes)
      .set({ usedAt: revokedAt })
      .where(eq(recoveryCodes.id, code?.id ?? ''));

    const response = await exportAccount(app, cookie);

    const parsed = AccountExportSchema.parse(response.body);
    expect(parsed.recoveryCodes).toEqual({ total: body.recoveryCodes.length, used: 1 });
    expect(parsed.sessions.find((session) => session.id === revokedId)).toMatchObject({
      revokedAt: revokedAt.toISOString(),
      current: false,
    });
  });

  it('PRIV-04 memberships of soft-deleted organizations are left out', async () => {
    const app = buildTestApp();
    const db = sharedDb();
    const { body, cookie } = await signUp(app);
    const deleted = buildOrganization({ deletedAt: new Date() });
    await db.insert(organizations).values(deleted);
    await db.insert(memberships).values(buildMembership(deleted.id, body.user.id, 'agent'));

    const response = await exportAccount(app, cookie);

    const parsed = AccountExportSchema.parse(response.body);
    expect(parsed.memberships.map((item) => item.organizationId)).toEqual([body.organization.id]);
  });

  it('PRIV-04 audit events are capped at the newest 5000', async () => {
    const app = buildTestApp();
    const db = sharedDb();
    const { body, cookie } = await signUp(app);
    const total = ACCOUNT_EXPORT_AUDIT_EVENT_LIMIT + 3;
    const base = Date.parse('2026-01-01T00:00:00.000Z');
    const rows = Array.from({ length: total }, (_unused, index) =>
      buildAuditEvent(body.organization.id, {
        actorUserId: body.user.id,
        createdAt: new Date(base + index * 1000),
      }),
    );
    for (let start = 0; start < rows.length; start += 1000) {
      await db.insert(auditEvents).values(rows.slice(start, start + 1000));
    }

    const response = await exportAccount(app, cookie);

    const parsed = AccountExportSchema.parse(response.body);
    expect(parsed.auditEvents).toHaveLength(ACCOUNT_EXPORT_AUDIT_EVENT_LIMIT);
    expect(parsed.auditEvents[0]?.createdAt).toBe(
      new Date(base + (total - 1) * 1000).toISOString(),
    );
    expect(parsed.auditEvents.at(-1)?.createdAt).toBe(new Date(base + 3 * 1000).toISOString());
  });

  it('PRIV-04 the file is an attachment that is never cached or sniffed', async () => {
    const app = buildTestApp({ clock: () => new Date('2026-03-04T10:00:00.000Z') });
    const { cookie } = await signUp(app);

    const response = await exportAccount(app, cookie);

    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="relaybird-account-2026-03-04.json"',
    );
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-type']).toContain('application/json');
  });

  it('PRIV-04 without a session the export answers UNAUTHENTICATED', async () => {
    const response = await exportAccount(buildTestApp());

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('PRIV-04 the sixth export in an hour answers RATE_LIMITED with retryAfterSeconds', async () => {
    const app = buildTestApp();
    const { cookie } = await signUp(app);

    for (let index = 0; index < 5; index += 1) {
      expect((await exportAccount(app, cookie)).status).toBe(200);
    }
    const limited = await exportAccount(app, cookie);

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    const { retryAfterSeconds } = (limited.body as { details: { retryAfterSeconds: number } })
      .details;
    expect(retryAfterSeconds).toBeGreaterThan(0);
    expect(limited.headers['retry-after']).toBe(String(retryAfterSeconds));
  });

  it('SEG-18 the log line carries the user id only', async () => {
    const capture = captureLines();
    const app = buildTestApp({
      logger: createLogger({ level: 'info', destination: capture.destination }),
    });
    const { body, cookie } = await signUp(app, { name: 'Zeferino Quokka' });

    await exportAccount(app, cookie);

    const lines = capture
      .raw()
      .split('\n')
      .filter((line) => line.includes('account export'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(body.user.id);
    expect(capture.raw()).not.toContain(body.user.email);
    expect(capture.raw()).not.toContain('Zeferino Quokka');
  });
});
