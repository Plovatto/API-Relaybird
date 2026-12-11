import { and, eq, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgInsertValue, PgTable } from 'drizzle-orm/pg-core';
import type { Database } from './client.js';

export type ScopedTable = PgTable & { organizationId: AnyPgColumn };

export type ScopedRow<T extends ScopedTable> = T['$inferSelect'];

export type ScopedInsert<T extends ScopedTable> = Omit<PgInsertValue<T>, 'organizationId'>;

export type ScopedChanges<T extends ScopedTable> = {
  [K in keyof Omit<T['$inferInsert'], 'organizationId'>]?:
    Omit<T['$inferInsert'], 'organizationId'>[K] | SQL;
};

export const scoped = (db: Database, organizationId: string) => {
  const inOrganization = (table: ScopedTable, where: SQL | undefined): SQL | undefined =>
    and(eq(table.organizationId, organizationId), where);

  const select = async <T extends ScopedTable>(table: T, where?: SQL): Promise<ScopedRow<T>[]> => {
    const source: PgTable = table;
    const rows: unknown = await db.select().from(source).where(inOrganization(table, where));
    return rows as ScopedRow<T>[];
  };

  const insert = async <T extends ScopedTable>(
    table: T,
    values: ScopedInsert<T>[],
  ): Promise<ScopedRow<T>[]> => {
    const rows = values.map((value) => ({ ...value, organizationId }));
    const inserted: unknown = await db
      .insert(table)
      .values(rows as unknown as PgInsertValue<T>[])
      .returning();
    return inserted as ScopedRow<T>[];
  };

  const update = async <T extends ScopedTable>(
    table: T,
    changes: ScopedChanges<T>,
    where?: SQL,
  ): Promise<ScopedRow<T>[]> => {
    const updated: unknown = await db
      .update(table)
      .set({ ...changes, organizationId })
      .where(inOrganization(table, where))
      .returning();
    return updated as ScopedRow<T>[];
  };

  const remove = async <T extends ScopedTable>(table: T, where?: SQL): Promise<ScopedRow<T>[]> => {
    const removed: unknown = await db.delete(table).where(inOrganization(table, where)).returning();
    return removed as ScopedRow<T>[];
  };

  return { organizationId, within: inOrganization, select, insert, update, remove };
};
