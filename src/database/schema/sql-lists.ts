import { sql } from 'drizzle-orm';

export const quoted = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));
