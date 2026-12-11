import { count, eq } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  citations,
  conversations,
  documents,
  messages,
  unansweredQuestions,
  visitors,
} from '../../database/schema/index.js';
import { scoped, type ScopedInsert } from '../../database/scoped.js';

export interface SampleRows {
  visitors: ScopedInsert<typeof visitors>[];
  conversations: ScopedInsert<typeof conversations>[];
  messages: ScopedInsert<typeof messages>[];
  citations: ScopedInsert<typeof citations>[];
  unansweredQuestions: ScopedInsert<typeof unansweredQuestions>[];
}

export const countConversations = async (db: Database, organizationId: string): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(conversations)
    .where(eq(conversations.organizationId, organizationId));
  return row?.total ?? 0;
};

export const findDocumentIdsByTitle = async (
  db: Database,
  organizationId: string,
): Promise<Map<string, string>> => {
  const rows = await scoped(db, organizationId).select(documents);
  return new Map(rows.map(({ title, id }) => [title, id]));
};

export const insertSampleRows = async (
  db: Database,
  organizationId: string,
  rows: SampleRows,
): Promise<void> => {
  const scope = scoped(db, organizationId);
  await scope.insert(visitors, rows.visitors);
  await scope.insert(conversations, rows.conversations);
  await scope.insert(messages, rows.messages);
  if (rows.citations.length > 0) await scope.insert(citations, rows.citations);
  if (rows.unansweredQuestions.length > 0) {
    await scope.insert(unansweredQuestions, rows.unansweredQuestions);
  }
};
