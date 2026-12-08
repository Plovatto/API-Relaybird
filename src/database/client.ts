import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema/index.js';

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const createPool = (connectionString: string, options: PoolConfig = {}): Pool =>
  new Pool({ connectionString, ...options });

export const createDatabase = (pool: Pool) => drizzle(pool, { schema });

export { schema };
