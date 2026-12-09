import { v7 as uuidv7 } from 'uuid';
import { EMBEDDING } from '../../src/config/documents.js';
import type { NewChunk, NewDocument, NewFaqEntry } from '../../src/database/schema/index.js';

export const buildDocument = (
  organizationId: string,
  overrides: Partial<NewDocument> = {},
): NewDocument => ({
  id: uuidv7(),
  organizationId,
  title: 'Delivery policy',
  sourceType: 'pdf',
  contentHash: `hash-${uuidv7()}`,
  ...overrides,
});

export const buildEmbedding = (dimensions: number = EMBEDDING.dimensions): number[] =>
  Array.from({ length: dimensions }, (_, index) => (index === 0 ? 1 : 0));

export const buildAngledEmbedding = (angle: number): number[] =>
  Array.from({ length: EMBEDDING.dimensions }, (_, index) => {
    if (index === 0) return Math.cos(angle);
    return index === 1 ? Math.sin(angle) : 0;
  });

export const buildChunk = (
  organizationId: string,
  documentId: string,
  overrides: Partial<NewChunk> = {},
): NewChunk => ({
  id: uuidv7(),
  organizationId,
  documentId,
  documentVersion: 1,
  position: 0,
  content: 'Delivery takes three business days',
  tokenCount: 9,
  embedding: buildEmbedding(),
  ...overrides,
});

export const buildFaqEntry = (
  organizationId: string,
  documentId: string,
  overrides: Partial<NewFaqEntry> = {},
): NewFaqEntry => ({
  id: uuidv7(),
  organizationId,
  documentId,
  question: 'How long is delivery?',
  answer: 'Three business days.',
  ...overrides,
});
