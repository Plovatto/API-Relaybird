const KILOBYTE = 1024;
const MEGABYTE = 1024 * KILOBYTE;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;

export const DOCUMENT_TITLE_MAX_LENGTH = 200;
export const DOCUMENT_UNTITLED = 'Untitled';

export const MAX_UPLOAD_BYTES = 10 * MEGABYTE;
export const MAX_TEXT_UPLOAD_BYTES = 2 * MEGABYTE;
export const MAX_CONCURRENT_UPLOAD_BODIES = 2;

export const MAX_PDF_PAGES = 200;

export const ZIP_LIMITS = {
  maxEntries: 1000,
  maxUncompressedBytes: 50 * MEGABYTE,
} as const;

export const FAQ_CSV_LIMITS = {
  maxBytes: MEGABYTE,
  maxRows: 1000,
  maxReportedRows: 20,
} as const;

export const FAQ_LIMITS = {
  maxEntries: 1000,
  questionMaxLength: 300,
  answerMaxLength: 3000,
} as const;

export const MANUAL_FAQ_TITLE = 'FAQ';

export const MIN_EXTRACTED_CHARACTERS = 20;

export const CHUNKING = {
  maxTokens: 800,
  overlapTokens: 100,
  charactersPerToken: 4,
} as const;

export const EXTRACTION = {
  timeoutMs: MINUTE_MS,
  maxOldGenerationSizeMb: 128,
  maxYoungGenerationSizeMb: 32,
} as const;

export const URL_IMPORT = {
  allowedProtocols: ['http:', 'https:'],
  allowedPorts: [80, 443],
  maxUrlLength: 2048,
  maxRedirects: 3,
  timeoutMs: 10 * SECOND_MS,
  maxBodyBytes: 2 * MEGABYTE,
  htmlContentTypes: ['text/html', 'application/xhtml+xml'],
} as const;

export const UPLOAD_RATE_LIMIT = { windowMs: 60 * MINUTE_MS, limit: 20 } as const;

export const EMBEDDING = {
  dimensions: 768,
  batchSize: 50,
  maxRateLimitWaits: 3,
  defaultRateLimitWaitMs: 30 * SECOND_MS,
  maxRateLimitWaitMs: MINUTE_MS,
  progressStepPercent: 10,
} as const;

export const DOCUMENT_INGEST_JOB = {
  type: 'document.ingest',
  maxAttempts: 4,
  retryDelaysMs: [30 * SECOND_MS, 2 * MINUTE_MS, 10 * MINUTE_MS],
} as const;
