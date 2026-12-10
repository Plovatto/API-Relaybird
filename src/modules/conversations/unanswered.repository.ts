import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import { unansweredQuestions } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export const insertUnansweredQuestion = async (
  db: Database,
  organizationId: string,
  messageId: string,
  normalizedText: string,
  now: Date,
): Promise<void> => {
  await scoped(db, organizationId).insert(unansweredQuestions, [
    { id: uuidv7(), messageId, normalizedText, createdAt: now },
  ]);
};
