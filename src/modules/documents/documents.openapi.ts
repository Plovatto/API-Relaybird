import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  ChunkListQuerySchema,
  DocumentChunkListResponseSchema,
  DocumentListQuerySchema,
  DocumentListResponseSchema,
  DocumentParamsSchema,
  DocumentSchema,
  DocumentUsageSchema,
  DocumentsOrganizationParamsSchema,
  ImportFaqCsvBodySchema,
  ImportUrlBodySchema,
  UpdateDocumentBodySchema,
  UploadDocumentBodySchema,
} from './documents.model.js';

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const NOT_FOUND_ORG =
  'NOT_FOUND: malformed id, unknown or deleted organization, or the user is not a member.';
const NOT_FOUND_DOCUMENT = `${NOT_FOUND_ORG} Also when the document id is malformed or does not belong to this organization.`;
const UNAUTHENTICATED = 'UNAUTHENTICATED: no valid session cookie.';
const RATE_LIMITED = 'RATE_LIMITED: more than 300 requests per minute for this user.';

export const registerDocumentsOpenApi = (registry: OpenAPIRegistry): void => {
  const document = registry.register('Document', DocumentSchema);
  const list = registry.register('DocumentListResponse', DocumentListResponseSchema);
  const usage = registry.register('DocumentUsage', DocumentUsageSchema);
  const chunkList = registry.register('DocumentChunkListResponse', DocumentChunkListResponseSchema);
  const body = registry.register('UpdateDocumentBody', UpdateDocumentBodySchema);
  const uploadBody = registry.register('UploadDocumentBody', UploadDocumentBodySchema);
  const faqCsvBody = registry.register('ImportFaqCsvBody', ImportFaqCsvBodySchema);
  const urlBody = registry.register('ImportUrlBody', ImportUrlBodySchema);

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/documents',
    summary: 'Upload a PDF, DOCX, TXT or MD file to the knowledge base',
    description:
      'multipart/form-data with exactly one part named file and no other part. The type is decided by the bytes (extension and Content-Type are ignored); PDF and DOCX accept up to 10 MB, TXT and MD up to 2 MB. The document is created queued and processed in the background: follow status and progress through the document routes. At most 20 uploads per hour per organization across every upload route. Requires documents:write (owner and admin).',
    tags: ['documents'],
    request: {
      params: DocumentsOrganizationParamsSchema,
      body: { content: { 'multipart/form-data': { schema: uploadBody } } },
    },
    responses: {
      202: {
        description: 'The accepted document, queued for ingestion.',
        content: { 'application/json': { schema: document } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: not multipart, no file part, a second file or any other part. FILE_TYPE_NOT_ALLOWED: the bytes are not a PDF, DOCX or UTF-8 text file (details.reason). DOCUMENT_TOO_LARGE: the file passes the limit of its type (details.limitBytes).',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(
        'FORBIDDEN: the role of the member lacks documents:write. ORIGIN_NOT_ALLOWED: the Origin header is missing or not the web origin.',
      ),
      404: errorResponse(NOT_FOUND_ORG),
      409: errorResponse(
        'DOCUMENT_DUPLICATE: the organization already has a file with the same content (details.documentId).',
      ),
      422: errorResponse(
        'PLAN_LIMIT_REACHED: the plan limit of documents, storage or chunks is reached (details.resource, limit, used).',
      ),
      429: errorResponse(
        'RATE_LIMITED: more than 20 uploads in an hour for this organization, or more than 300 requests per minute for this user.',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/documents/faq-csv',
    summary: 'Import a FAQ from a CSV file',
    description:
      'multipart/form-data with exactly one part named file: UTF-8 text, at most 1 MB and 1,000 data rows, with a header containing question and answer (case-insensitive; other columns are ignored), questions of 1 to 300 and answers of 1 to 3,000 characters, empty rows skipped. The file is validated before anything is stored. The document is created queued with source type csv and replaced as a whole on a new import. Shares the limit of 20 uploads per hour per organization. Requires documents:write (owner and admin).',
    tags: ['documents'],
    request: {
      params: DocumentsOrganizationParamsSchema,
      body: { content: { 'multipart/form-data': { schema: faqCsvBody } } },
    },
    responses: {
      202: {
        description: 'The accepted document, queued for ingestion.',
        content: { 'application/json': { schema: document } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: not multipart, no file part, a second file or any other part, or invalid CSV content (details.rows lists up to 20 of { row, column, reason } and details.errorCount the total). FILE_TYPE_NOT_ALLOWED: the bytes are not UTF-8 text (details.reason). DOCUMENT_TOO_LARGE: the file passes 1 MB (details.limitBytes).',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(
        'FORBIDDEN: the role of the member lacks documents:write. ORIGIN_NOT_ALLOWED: the Origin header is missing or not the web origin.',
      ),
      404: errorResponse(NOT_FOUND_ORG),
      409: errorResponse(
        'DOCUMENT_DUPLICATE: the organization already has a file with the same content (details.documentId).',
      ),
      422: errorResponse(
        'PLAN_LIMIT_REACHED: the plan limit of documents, storage or chunks is reached (details.resource, limit, used).',
      ),
      429: errorResponse(
        'RATE_LIMITED: more than 20 uploads in an hour for this organization, or more than 300 requests per minute for this user.',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/documents/url',
    summary: 'Import one public web page into the knowledge base',
    description:
      'JSON { url }. The address is normalized (lowercase scheme and host, no fragment, no default port) and checked before anything is created: only http and https on port 80 or 443, no credentials, and every address of the host must be public. The document is created queued with source type url; the worker fetches the page (at most 3 redirects, each checked again, 10 s, 2 MB, HTML only), stores the original HTML and extracts the main content. Fetch failures end the document failed with URL_BLOCKED, URL_UNREACHABLE (after the retries), DOCUMENT_TOO_LARGE or PLAN_LIMIT_REACHED. Reprocessing a ready URL document fetches the page again. Shares the limit of 20 uploads per hour per organization. Requires documents:write (owner and admin).',
    tags: ['documents'],
    request: {
      params: DocumentsOrganizationParamsSchema,
      body: { content: { 'application/json': { schema: urlBody } } },
    },
    responses: {
      202: {
        description: 'The accepted document, queued for ingestion.',
        content: { 'application/json': { schema: document } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: missing, empty or oversized url (up to 2,048 characters). URL_BLOCKED: not a valid http or https address, credentials or another port in it, or a host with a private, loopback, link-local or reserved address.',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(
        'FORBIDDEN: the role of the member lacks documents:write. ORIGIN_NOT_ALLOWED: the Origin header is missing or not the web origin.',
      ),
      404: errorResponse(NOT_FOUND_ORG),
      409: errorResponse(
        'DOCUMENT_DUPLICATE: the organization already imported the same normalized address (details.documentId).',
      ),
      422: errorResponse(
        'PLAN_LIMIT_REACHED: the plan limit of documents or chunks is reached (details.resource, limit, used).',
      ),
      429: errorResponse(
        'RATE_LIMITED: more than 20 uploads in an hour for this organization, or more than 300 requests per minute for this user.',
      ),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/documents',
    summary: 'Documents of the knowledge base, newest first',
    tags: ['documents'],
    request: { params: DocumentsOrganizationParamsSchema, query: DocumentListQuerySchema },
    responses: {
      200: {
        description:
          'A page of documents. q filters by title, case-insensitive and literal (up to 100 characters). Requires documents:read (owner, admin and agent). Pass nextCursor back as cursor for the next page.',
        content: { 'application/json': { schema: list } },
      },
      400: errorResponse('VALIDATION_FAILED: invalid q, limit (1 to 100) or cursor.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:read.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/documents/usage',
    summary: 'Used and allowed documents, storage and chunks of the plan',
    description:
      'Inactive documents count: they still use storage and chunks. Requires documents:read.',
    tags: ['documents'],
    request: { params: DocumentsOrganizationParamsSchema },
    responses: {
      200: {
        description: 'The used amount and the plan limit of each resource.',
        content: { 'application/json': { schema: usage } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:read.'),
      404: errorResponse(NOT_FOUND_ORG),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/documents/{id}',
    summary: 'One document',
    tags: ['documents'],
    request: { params: DocumentParamsSchema },
    responses: {
      200: {
        description: 'The document. Requires documents:read.',
        content: { 'application/json': { schema: document } },
      },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:read.'),
      404: errorResponse(NOT_FOUND_DOCUMENT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/orgs/{orgId}/documents/{id}/chunks',
    summary: 'Extracted chunks of the live version of a document, in order',
    description:
      'Content and token estimate only, never embeddings. Pass nextCursor back as cursor for the next page. Requires documents:read.',
    tags: ['documents'],
    request: { params: DocumentParamsSchema, query: ChunkListQuerySchema },
    responses: {
      200: {
        description: 'A page of chunks ordered by position.',
        content: { 'application/json': { schema: chunkList } },
      },
      400: errorResponse('VALIDATION_FAILED: invalid limit (1 to 100) or cursor.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:read.'),
      404: errorResponse(NOT_FOUND_DOCUMENT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/orgs/{orgId}/documents/{id}',
    summary: 'Rename, activate or deactivate a document',
    description:
      'At least one of title (1 to 200 characters) and isActive. Changing isActive bumps the knowledge base version; the document and its chunks are kept. Requires documents:write (owner and admin).',
    tags: ['documents'],
    request: {
      params: DocumentParamsSchema,
      body: { content: { 'application/json': { schema: body } } },
    },
    responses: {
      200: {
        description: 'The updated document.',
        content: { 'application/json': { schema: document } },
      },
      400: errorResponse('VALIDATION_FAILED: empty or oversized title, or an empty body.'),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:write.'),
      404: errorResponse(NOT_FOUND_DOCUMENT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/orgs/{orgId}/documents/{id}',
    summary: 'Delete a document',
    description:
      'Removes the document, its chunks and FAQ entries at once, bumps the knowledge base version, writes a document.deleted audit event and queues the removal of the stored file. Requires documents:write (owner and admin).',
    tags: ['documents'],
    request: { params: DocumentParamsSchema },
    responses: {
      204: { description: 'The document was deleted.' },
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:write.'),
      404: errorResponse(NOT_FOUND_DOCUMENT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/orgs/{orgId}/documents/{id}/reprocess',
    summary: 'Reprocess a document',
    description:
      'Allowed for failed documents of any type and for ready URL documents. Starts a new revision and queues it; the chunks of the live version stay searchable until the new version is ready. Requires documents:write (owner and admin).',
    tags: ['documents'],
    request: { params: DocumentParamsSchema },
    responses: {
      202: {
        description: 'The document, now queued.',
        content: { 'application/json': { schema: document } },
      },
      400: errorResponse(
        'INVALID_TRANSITION: the document is not failed and is not a ready URL document.',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse('FORBIDDEN: the role of the member lacks documents:write.'),
      404: errorResponse(NOT_FOUND_DOCUMENT),
      429: errorResponse(RATE_LIMITED),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/orgs/{orgId}/documents/{id}/file',
    summary: 'Replace the file of a document with a new version',
    description:
      'multipart/form-data with exactly one part named file and no other part. Only PDF, DOCX, TXT and MD documents accept a PDF, DOCX, TXT or MD file, and a CSV document refuses every file here. The previous chunks stay searchable until the new version is ready. Shares the 20 uploads per hour limit of every upload route. Requires documents:write (owner and admin).',
    tags: ['documents'],
    request: {
      params: DocumentParamsSchema,
      body: { content: { 'multipart/form-data': { schema: uploadBody } } },
    },
    responses: {
      202: {
        description: 'The document, queued again with its next revision.',
        content: { 'application/json': { schema: document } },
      },
      400: errorResponse(
        'VALIDATION_FAILED: not multipart, no file part, a second file or any other part. FILE_TYPE_NOT_ALLOWED: the bytes are not a supported file, or their kind is outside the family of the document (details.reason). DOCUMENT_TOO_LARGE: the file passes the limit of its type. INVALID_TRANSITION: the document is a URL or a manual FAQ.',
      ),
      401: errorResponse(UNAUTHENTICATED),
      403: errorResponse(
        'FORBIDDEN: the role of the member lacks documents:write. ORIGIN_NOT_ALLOWED: the Origin header is missing or not the web origin.',
      ),
      404: errorResponse(NOT_FOUND_DOCUMENT),
      409: errorResponse(
        'DOCUMENT_DUPLICATE: the organization already has a file with the same content, possibly this document itself (details.documentId).',
      ),
      422: errorResponse(
        'PLAN_LIMIT_REACHED: the new size would pass the storage limit (details.resource, limit, used).',
      ),
      429: errorResponse(
        'RATE_LIMITED: more than 20 uploads in an hour for this organization, or more than 300 requests per minute for this user.',
      ),
    },
  });
};
