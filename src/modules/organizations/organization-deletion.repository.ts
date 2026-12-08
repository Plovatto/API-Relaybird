import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { organizations } from '../../database/schema/index.js';

export const markOrganizationDeleted = async (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<boolean> => {
  const updated = await db
    .update(organizations)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(organizations.id, organizationId), isNull(organizations.deletedAt)))
    .returning({ id: organizations.id });
  return updated.length > 0;
};

export const isOrganizationActive = async (
  db: Database,
  organizationId: string,
): Promise<boolean> => {
  const rows = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(and(eq(organizations.id, organizationId), isNull(organizations.deletedAt)));
  return rows.length > 0;
};

export const purgeDeletedOrganization = async (
  db: Database,
  organizationId: string,
): Promise<void> => {
  await db
    .delete(organizations)
    .where(and(eq(organizations.id, organizationId), isNotNull(organizations.deletedAt)));
};
