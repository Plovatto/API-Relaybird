import { and, asc, cosineDistance, eq, gt, sql } from 'drizzle-orm';
import { RETRIEVAL } from '../../config/retrieval.js';
import type { Database } from '../../database/client.js';
import { chunks, documents } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export interface NearestChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sourceUrl: string | null;
  content: string;
  distance: number;
}

export const findNearestChunks = (
  db: Database,
  organizationId: string,
  embedding: number[],
  limit: number,
): Promise<NearestChunk[]> =>
  db.transaction(async (tx) => {
    await tx.execute(sql.raw(`SET LOCAL hnsw.ef_search = ${String(RETRIEVAL.hnswEfSearch)}`));
    const distance = cosineDistance(chunks.embedding, embedding);
    const rows = await tx
      .select({
        chunkId: chunks.id,
        documentId: chunks.documentId,
        documentTitle: documents.title,
        sourceUrl: documents.sourceUrl,
        content: chunks.content,
        distance: sql<string | number>`${distance}`,
      })
      .from(chunks)
      .innerJoin(
        documents,
        and(
          eq(documents.id, chunks.documentId),
          eq(documents.organizationId, chunks.organizationId),
        ),
      )
      .where(
        scoped(tx, organizationId).within(
          chunks,
          and(
            eq(chunks.documentVersion, documents.version),
            gt(documents.version, 0),
            eq(documents.isActive, true),
          ),
        ),
      )
      .orderBy(distance, asc(chunks.id))
      .limit(limit);
    return rows.map((row) => ({ ...row, distance: Number(row.distance) }));
  });
