import { RETRIEVAL } from '../../config/retrieval.js';
import type { Database } from '../../database/client.js';
import { findNearestChunks } from './retrieval.repository.js';

export interface ChunkMatch {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sourceUrl: string | null;
  content: string;
  score: number;
}

export interface SearchChunksOptions {
  limit?: number;
}

export const searchChunks = async (
  db: Database,
  organizationId: string,
  embedding: number[],
  options: SearchChunksOptions = {},
): Promise<ChunkMatch[]> => {
  const nearest = await findNearestChunks(
    db,
    organizationId,
    embedding,
    options.limit ?? RETRIEVAL.defaultLimit,
  );
  return nearest.map(({ distance, ...match }) => ({ ...match, score: 1 - distance }));
};
