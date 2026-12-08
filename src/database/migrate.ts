import { fileURLToPath } from 'node:url';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

export const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface MigrationLocation {
  migrationsSchema?: string;
  migrationsTable?: string;
}

export const runMigrations = async (
  db: NodePgDatabase<Record<string, unknown>>,
  location: MigrationLocation = {},
): Promise<void> => {
  await migrate(db, { migrationsFolder, ...location });
};
