import { randomUUID } from 'node:crypto';
import { createDatabase, createPool } from '../../src/database/client.js';
import { runMigrations } from '../../src/database/migrate.js';

const requireDatabaseUrl = (): string => {
  const url = process.env['DATABASE_URL_TEST'];
  if (url === undefined || url === '') {
    throw new Error('DATABASE_URL_TEST must be set to run the Postgres integration tests');
  }
  return url;
};

export const createPgTestDb = async () => {
  const schemaName = `test_${randomUUID().replaceAll('-', '')}`;
  const url = requireDatabaseUrl();

  const admin = createPool(url, { max: 1 });
  await admin.query(`CREATE SCHEMA "${schemaName}"`);

  const pool = createPool(url, { max: 1, options: `-c search_path=${schemaName},public` });
  const db = createDatabase(pool);

  const migrate = () => runMigrations(db, { migrationsSchema: schemaName });
  await migrate();

  const close = async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    await admin.end();
  };

  return { db, pool, schemaName, migrate, close };
};
