import { and, asc, count, gt, inArray, isNull, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Database } from '../../database/client.js';
import { conversations, organizations, visitors, type Plan } from '../../database/schema/index.js';
import { scoped, type ScopedTable } from '../../database/scoped.js';

type RetentionTable = ScopedTable & { id: AnyPgColumn };

const RETENTION_TABLES = { conversations, visitors } as const satisfies Record<
  string,
  RetentionTable
>;

export type RetentionTarget = keyof typeof RETENTION_TABLES;

export interface RetentionOrganization {
  id: string;
  plan: Plan;
  retentionGraceUntil: Date | null;
}

export const listLiveOrganizations = (
  db: Database,
  afterId: string | undefined,
  limit: number,
): Promise<RetentionOrganization[]> =>
  db
    .select({
      id: organizations.id,
      plan: organizations.plan,
      retentionGraceUntil: organizations.retentionGraceUntil,
    })
    .from(organizations)
    .where(
      and(
        isNull(organizations.deletedAt),
        afterId === undefined ? undefined : gt(organizations.id, afterId),
      ),
    )
    .orderBy(asc(organizations.id))
    .limit(limit);

export const countExpired = async (
  db: Database,
  target: RetentionTarget,
  organizationId: string,
  filter: SQL,
): Promise<number> => {
  const table: RetentionTable = RETENTION_TABLES[target];
  const [row] = await db
    .select({ total: count() })
    .from(table)
    .where(scoped(db, organizationId).within(table, filter));
  return row?.total ?? 0;
};

export const deleteExpiredBatch = async (
  db: Database,
  target: RetentionTarget,
  organizationId: string,
  filter: SQL,
  limit: number,
): Promise<number> => {
  const table: RetentionTable = RETENTION_TABLES[target];
  const scope = scoped(db, organizationId);
  const batch = db
    .select({ id: table.id })
    .from(table)
    .where(scope.within(table, filter))
    .orderBy(asc(table.id))
    .limit(limit);
  const removed = await db
    .delete(table)
    .where(scope.within(table, inArray(table.id, batch)))
    .returning({ id: table.id });
  return removed.length;
};
