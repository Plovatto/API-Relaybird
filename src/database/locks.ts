import { eq } from 'drizzle-orm';
import type { Database } from './client.js';
import { organizations } from './schema/index.js';

export const lockOrganization = async (db: Database, organizationId: string): Promise<void> => {
  await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .for('update');
};
