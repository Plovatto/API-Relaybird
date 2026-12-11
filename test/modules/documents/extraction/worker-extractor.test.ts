import { describe, expect, it, vi } from 'vitest';

const unpdfLoads = vi.hoisted(() => ({ count: 0 }));

vi.mock('unpdf', async (importOriginal) => {
  unpdfLoads.count += 1;
  return importOriginal();
});

import { EXTRACTION } from '../../../../src/config/documents.js';
import {
  ExtractionCrashError,
  ExtractionError,
} from '../../../../src/modules/documents/extraction/errors.js';
import {
  DEFAULT_RESOURCE_LIMITS,
  createWorkerExtractor,
} from '../../../../src/modules/documents/extraction/worker-extractor.js';
import { buildPdf } from '../../../helpers/document-files.js';

const encode = (text: string) => new TextEncoder().encode(text);
const fixtureScript = (name: string) =>
  new URL(`../../../fixtures/workers/${name}`, import.meta.url);
const WORKER_TEST_TIMEOUT_MS = 30_000;
const SLOW_WORKER_DEADLINE_MS = WORKER_TEST_TIMEOUT_MS * 2;
const SMALL_LIMITS = { maxOldGenerationSizeMb: 24, maxYoungGenerationSizeMb: 4 };

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (caught: unknown) => caught,
  );

describe('worker text extraction', { timeout: WORKER_TEST_TIMEOUT_MS }, () => {
  it('SEG-13 extraction runs in a worker thread', async () => {
    const extractor = createWorkerExtractor();

    const text = await extractor.extract('txt', encode('Plain text that is long enough to count.'));
    const pdf = await extractor.extract('pdf', buildPdf([['A paragraph inside a PDF page.']]));

    expect(text).toEqual({
      blocks: [{ kind: 'paragraph', text: 'Plain text that is long enough to count.' }],
    });
    expect(pdf).toEqual({
      blocks: [{ kind: 'paragraph', text: 'A paragraph inside a PDF page.' }],
    });
    expect(unpdfLoads.count).toBe(0);
  });

  it('SEG-13 a worker that runs past the timeout is terminated with PROCESSING_FAILED', async () => {
    const extractor = createWorkerExtractor({
      script: fixtureScript('endless-loop.mjs'),
      timeoutMs: 100,
    });

    const error = await failure(extractor.extract('txt', encode('anything')));

    expect(error).toBeInstanceOf(ExtractionError);
    expect(error).toMatchObject({ code: 'PROCESSING_FAILED' });
  });

  it('SEG-13 a worker that passes the memory limit fails with DOCUMENT_TOO_LARGE', async () => {
    const extractor = createWorkerExtractor({
      script: fixtureScript('memory-hog.mjs'),
      timeoutMs: SLOW_WORKER_DEADLINE_MS,
      resourceLimits: SMALL_LIMITS,
    });

    const error = await failure(extractor.extract('txt', encode('anything')));

    expect(error).toMatchObject({ code: 'DOCUMENT_TOO_LARGE' });
  });

  it('a crashing script gives a retryable error', async () => {
    const extractor = createWorkerExtractor({
      script: fixtureScript('crash.mjs'),
      timeoutMs: SLOW_WORKER_DEADLINE_MS,
    });

    const error = await failure(extractor.extract('txt', encode('anything')));

    expect(error).toBeInstanceOf(ExtractionCrashError);
    expect(error).not.toBeInstanceOf(ExtractionError);
  });

  it('keeps the extraction error code raised inside the worker', async () => {
    const extractor = createWorkerExtractor();

    const error = await failure(extractor.extract('txt', encode('--- ... 123 ---')));

    expect(error).toMatchObject({ code: 'DOCUMENT_NO_TEXT' });
  });

  it('defaults are 60,000 ms and 128 MB old generation', () => {
    expect(EXTRACTION.timeoutMs).toBe(60_000);
    expect(DEFAULT_RESOURCE_LIMITS).toEqual({
      maxOldGenerationSizeMb: 128,
      maxYoungGenerationSizeMb: 32,
    });
  });

  it('the input buffer is transferred and detached after the call', async () => {
    const bytes = encode('Plain text that is long enough to count.');
    const pending = createWorkerExtractor().extract('txt', bytes);

    expect(bytes.byteLength).toBe(0);
    await pending;
  });

  it('inline and worker extractors return the same result for each fixture', async () => {
    const fixtures = [
      ['txt', () => encode('Plain text that is long enough to count.')],
      ['md', () => encode('# Title\n\nBody text that is long enough to count.')],
      ['csv', () => encode('question,answer\nA?,B\n')],
      ['pdf', () => buildPdf([['A paragraph inside a PDF page.']])],
    ] as const;
    const { createInlineExtractor } =
      await import('../../../../src/modules/documents/extraction/text-extractor.js');
    const inline = createInlineExtractor();
    const worker = createWorkerExtractor();

    for (const [kind, build] of fixtures) {
      expect(await worker.extract(kind, build())).toEqual(await inline.extract(kind, build()));
    }
  }, 60_000);
});
