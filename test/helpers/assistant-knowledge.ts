import type { Database } from '../../src/database/client.js';
import { chunks, documents } from '../../src/database/schema/index.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { buildChunk, buildDocument } from './knowledge-rows.js';

export interface KnowledgeEntry {
  title: string;
  content: string;
  sourceUrl?: string;
}

export const insertKnowledge = async (
  db: Database,
  organizationId: string,
  entry: KnowledgeEntry,
) => {
  const document = buildDocument(organizationId, {
    version: 1,
    title: entry.title,
    sourceUrl: entry.sourceUrl ?? null,
  });
  await db.insert(documents).values(document);
  const [embedding] = await new FakeLlmProvider().embed([entry.content]);
  const chunk = buildChunk(organizationId, document.id, {
    content: entry.content,
    ...(embedding === undefined ? {} : { embedding }),
  });
  await db.insert(chunks).values(chunk);
  return { document, chunk };
};
