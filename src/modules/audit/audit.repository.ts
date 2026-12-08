import { and, desc, eq, gte, isNull, lt, lte, or } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  auditEvents,
  memberships,
  organizations,
  users,
  type AuditEvent,
  type NewAuditEvent,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { AuditFilters } from './audit.model.js';

export interface AuditEventRow {
  event: AuditEvent;
  actorName: string | null;
  actorDeletedAt: Date | null;
}

export const listActiveOrganizationIds = async (
  db: Database,
  userId: string,
): Promise<string[]> => {
  const rows = await db
    .select({ id: organizations.id })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), isNull(organizations.deletedAt)));
  return rows.map((row) => row.id);
};

export const insertAuditEvent = async (
  db: Database,
  organizationId: string,
  event: Omit<NewAuditEvent, 'organizationId'>,
): Promise<void> => {
  await scoped(db, organizationId).insert(auditEvents, [event]);
};

export const listAuditEvents = async (
  db: Database,
  organizationId: string,
  { type, from, to, cursor, limit }: AuditFilters,
): Promise<AuditEventRow[]> => {
  const scope = scoped(db, organizationId);
  const where = scope.within(
    auditEvents,
    and(
      type ? eq(auditEvents.type, type) : undefined,
      from ? gte(auditEvents.createdAt, from) : undefined,
      to ? lte(auditEvents.createdAt, to) : undefined,
      cursor
        ? or(
            lt(auditEvents.createdAt, cursor.createdAt),
            and(eq(auditEvents.createdAt, cursor.createdAt), lt(auditEvents.id, cursor.id)),
          )
        : undefined,
    ),
  );
  return db
    .select({
      event: auditEvents,
      actorName: users.name,
      actorDeletedAt: users.deletedAt,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(where)
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(limit + 1);
};
