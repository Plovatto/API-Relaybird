import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { kbVersions } from './schema/kb-versions.js';

export const bumpKbVersion = async (tx: Database, organizationId: string): Promise<number> => {
  const rows = await tx
    .insert(kbVersions)
    .values({ organizationId })
    .onConflictDoUpdate({
      target: kbVersions.organizationId,
      set: { version: sql`${kbVersions.version} + 1`, updatedAt: sql`now()` },
    })
    .returning({ version: kbVersions.version });
  return rows[0]?.version ?? 1;
};
