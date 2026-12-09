import { DOCUMENT_TITLE_MAX_LENGTH, URL_IMPORT } from '../../config/documents.js';
import {
  DOCUMENT_ERROR_CODES,
  DOCUMENT_SOURCE_TYPES,
  DOCUMENT_STATUSES,
  type Document,
} from '../../database/schema/index.js';
import {
  PageQuerySchema,
  PositionPageQuerySchema,
  pageResponseSchema,
} from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';

export const DOCUMENT_SEARCH_MAX_LENGTH = 100;

export const DocumentsOrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const DocumentParamsSchema = z.object({ orgId: z.uuid(), id: z.uuid() });

export const DocumentListQuerySchema = PageQuerySchema.extend({
  q: z.string().trim().max(DOCUMENT_SEARCH_MAX_LENGTH).optional(),
});

export const ChunkListQuerySchema = PositionPageQuerySchema;

export const UpdateDocumentBodySchema = z
  .object({
    title: z.string().trim().min(1).max(DOCUMENT_TITLE_MAX_LENGTH).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((body) => body.title !== undefined || body.isActive !== undefined, {
    error: 'at least one of title and isActive is required',
  });

export const UploadDocumentBodySchema = z.object({
  file: z
    .string()
    .openapi({ format: 'binary', description: 'The only part: a PDF, DOCX, TXT or MD file.' }),
});

export const ImportFaqCsvBodySchema = z.object({
  file: z.string().openapi({
    format: 'binary',
    description: 'The only part: a UTF-8 CSV file with question and answer columns.',
  }),
});

export const ImportUrlBodySchema = z.object({
  url: z.string().trim().min(1).max(URL_IMPORT.maxUrlLength).openapi({
    description: 'An http or https address of a public page, on port 80 or 443.',
    example: 'https://example.com/help/shipping',
  }),
});

export const DocumentSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  sourceType: z.enum(DOCUMENT_SOURCE_TYPES),
  sourceUrl: z.string().nullable(),
  sizeBytes: z.number().int(),
  status: z.enum(DOCUMENT_STATUSES),
  progress: z.number().int(),
  errorCode: z.enum(DOCUMENT_ERROR_CODES).nullable(),
  chunkCount: z.number().int(),
  citationCount: z.number().int(),
  isActive: z.boolean(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  createdBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});

export const DocumentListResponseSchema = pageResponseSchema(DocumentSchema);

export const DocumentChunkSchema = z.object({
  id: z.uuid(),
  position: z.number().int(),
  content: z.string(),
  tokenCount: z.number().int(),
});

export const DocumentChunkListResponseSchema = pageResponseSchema(DocumentChunkSchema);

const UsageEntrySchema = z.object({ used: z.number().int(), limit: z.number().int() });

export const DocumentUsageSchema = z.object({
  documents: UsageEntrySchema,
  storageBytes: UsageEntrySchema,
  chunks: UsageEntrySchema,
});

export type DocumentResponse = z.infer<typeof DocumentSchema>;
export type DocumentListResponse = z.infer<typeof DocumentListResponseSchema>;
export type DocumentChunkResponse = z.infer<typeof DocumentChunkSchema>;
export type DocumentChunkListResponse = z.infer<typeof DocumentChunkListResponseSchema>;
export type DocumentUsageResponse = z.infer<typeof DocumentUsageSchema>;
export type DocumentListQuery = z.infer<typeof DocumentListQuerySchema>;
export type ChunkListQuery = z.infer<typeof ChunkListQuerySchema>;
export type UpdateDocumentBody = z.infer<typeof UpdateDocumentBodySchema>;

export interface DocumentActor {
  userId: string;
  organizationId: string;
  ip?: string | undefined;
}

export interface DocumentRecord {
  document: Document;
  creatorName: string | null;
  creatorDeletedAt: Date | null;
  citationCount: number;
}

export interface DocumentTotals {
  documents: number;
  storageBytes: number;
  chunks: number;
}

export const toDocumentResponse = ({
  document,
  creatorName,
  creatorDeletedAt,
  citationCount,
}: DocumentRecord): DocumentResponse => ({
  id: document.id,
  title: document.title,
  sourceType: document.sourceType,
  sourceUrl: document.sourceUrl,
  sizeBytes: document.sizeBytes,
  status: document.status,
  progress: document.progress,
  errorCode: document.errorCode,
  chunkCount: document.chunkCount,
  citationCount,
  isActive: document.isActive,
  version: document.version,
  createdAt: document.createdAt.toISOString(),
  createdBy:
    document.createdBy !== null && creatorName !== null && creatorDeletedAt === null
      ? { id: document.createdBy, name: creatorName }
      : null,
});
