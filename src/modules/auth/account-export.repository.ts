import { and, count, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  auditEvents,
  memberships,
  messages,
  organizations,
  recoveryCodes,
  sessions,
  users,
} from '../../database/schema/index.js';

export const findExportUser = async (db: Database, userId: string) => {
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      locale: users.locale,
      theme: users.theme,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId));
  return row;
};

export const listExportMemberships = (db: Database, userId: string) =>
  db
    .select({
      organizationId: memberships.organizationId,
      organizationName: organizations.name,
      role: memberships.role,
      displayName: memberships.displayName,
      presence: memberships.presence,
      joinedAt: memberships.createdAt,
      lastSeenAt: memberships.lastSeenAt,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), isNull(organizations.deletedAt)))
    .orderBy(memberships.createdAt, memberships.id);

export const listExportSessions = (db: Database, userId: string, limit: number) =>
  db
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      lastUsedAt: sessions.lastUsedAt,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      userAgent: sessions.userAgent,
      ip: sessions.ip,
    })
    .from(sessions)
    .where(eq(sessions.userId, userId))
    .orderBy(desc(sessions.createdAt), desc(sessions.id))
    .limit(limit);

export const countExportRecoveryCodes = async (db: Database, userId: string) => {
  const [total] = await db
    .select({ value: count() })
    .from(recoveryCodes)
    .where(eq(recoveryCodes.userId, userId));
  const [used] = await db
    .select({ value: count() })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), isNotNull(recoveryCodes.usedAt)));
  return { total: total?.value ?? 0, used: used?.value ?? 0 };
};

export const listExportAuditEvents = (db: Database, userId: string, limit: number) =>
  db
    .select({
      organizationId: auditEvents.organizationId,
      type: auditEvents.type,
      targetType: auditEvents.targetType,
      createdAt: auditEvents.createdAt,
      ip: auditEvents.ip,
    })
    .from(auditEvents)
    .innerJoin(organizations, eq(organizations.id, auditEvents.organizationId))
    .where(and(eq(auditEvents.actorUserId, userId), isNull(organizations.deletedAt)))
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(limit);

export const countExportAgentMessages = (db: Database, userId: string) =>
  db
    .select({ organizationId: messages.organizationId, count: count() })
    .from(messages)
    .innerJoin(memberships, eq(memberships.id, messages.authorMembershipId))
    .innerJoin(organizations, eq(organizations.id, messages.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(messages.authorType, 'agent'),
        isNull(organizations.deletedAt),
      ),
    )
    .groupBy(messages.organizationId)
    .orderBy(messages.organizationId);
