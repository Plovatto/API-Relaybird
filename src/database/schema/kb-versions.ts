import { integer, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

export const kbVersions = pgTable('kb_versions', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type KbVersion = typeof kbVersions.$inferSelect;
