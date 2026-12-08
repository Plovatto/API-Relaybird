import { cosineDistance, sql } from 'drizzle-orm';
import { integer, pgTable, vector } from 'drizzle-orm/pg-core';
import type { Database } from '../../src/database/client.js';

const vectorItems = pgTable('vector_items', {
  id: integer('id').primaryKey(),
  embedding: vector('embedding', { dimensions: 3 }).notNull(),
});

export const rankByCosineDistance = async (db: Database, query: number[]) => {
  await db.execute(
    sql`CREATE TABLE vector_items (id integer PRIMARY KEY, embedding vector(3) NOT NULL)`,
  );
  await db.insert(vectorItems).values([
    { id: 1, embedding: [1, 0, 0] },
    { id: 2, embedding: [0, 1, 0] },
    { id: 3, embedding: [1, 1, 0] },
  ]);
  return db
    .select({ id: vectorItems.id, distance: cosineDistance(vectorItems.embedding, query) })
    .from(vectorItems)
    .orderBy(cosineDistance(vectorItems.embedding, query));
};
