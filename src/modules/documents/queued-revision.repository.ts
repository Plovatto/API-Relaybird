import { sql } from 'drizzle-orm';
import { documents } from '../../database/schema/index.js';

export const queuedRevisionChanges = (now: Date) => ({
  revision: sql`${documents.revision} + 1`,
  status: 'queued' as const,
  progress: 0,
  errorCode: null,
  updatedAt: now,
});
