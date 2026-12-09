import { Worker, type ResourceLimits } from 'node:worker_threads';
import { EXTRACTION } from '../../../config/documents.js';
import { ExtractionCrashError, ExtractionError } from './errors.js';
import type { ExtractionRequest, ExtractionResponse } from './extraction.worker.js';
import type { ExtractedContent, ExtractionKind } from './extract.js';
import type { TextExtractor } from './text-extractor.js';

const OUT_OF_MEMORY_CODE = 'ERR_WORKER_OUT_OF_MEMORY';

export type WorkerExtractorOptions = {
  script?: URL;
  timeoutMs?: number;
  resourceLimits?: ResourceLimits;
};

export const DEFAULT_RESOURCE_LIMITS: ResourceLimits = {
  maxOldGenerationSizeMb: EXTRACTION.maxOldGenerationSizeMb,
  maxYoungGenerationSizeMb: EXTRACTION.maxYoungGenerationSizeMb,
};

const isTypeScriptRuntime = () => import.meta.url.endsWith('.ts');

const defaultScript = () =>
  new URL(
    isTypeScriptRuntime() ? './extraction.worker.ts' : './extraction.worker.js',
    import.meta.url,
  );

const TYPESCRIPT_BOOTSTRAP =
  "const { workerData } = require('node:worker_threads'); import('tsx/esm/api').then(({ register }) => { register(); return import(workerData.script); });";

const startWorker = (script: URL, resourceLimits: ResourceLimits) =>
  script.pathname.endsWith('.ts')
    ? new Worker(TYPESCRIPT_BOOTSTRAP, {
        eval: true,
        resourceLimits,
        workerData: { script: script.href },
      })
    : new Worker(script, { resourceLimits });

const isErrorWithCode = (error: unknown, code: string) =>
  error instanceof Error && 'code' in error && error.code === code;

const prepareTransfer = (bytes: Uint8Array) => {
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
  if (whole && bytes.buffer instanceof ArrayBuffer) return { payload: bytes, buffer: bytes.buffer };
  const copy = new Uint8Array(bytes);
  return { payload: copy, buffer: copy.buffer };
};

export const createWorkerExtractor = ({
  script = defaultScript(),
  timeoutMs = EXTRACTION.timeoutMs,
  resourceLimits = DEFAULT_RESOURCE_LIMITS,
}: WorkerExtractorOptions = {}): TextExtractor => ({
  extract: (kind: ExtractionKind, bytes: Uint8Array) =>
    new Promise<ExtractedContent>((resolve, reject) => {
      const worker = startWorker(script, resourceLimits);
      let settled = false;

      const finish = (settle: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate();
        settle();
      };

      const fail = (error: Error) => {
        finish(() => {
          reject(error);
        });
      };

      const timer = setTimeout(() => {
        fail(new ExtractionError('PROCESSING_FAILED'));
      }, timeoutMs);

      worker.once('message', (response: ExtractionResponse) => {
        if (response.ok) {
          finish(() => {
            resolve(response.result);
          });
        } else {
          fail(new ExtractionError(response.code));
        }
      });
      worker.on('error', (error: unknown) => {
        fail(
          isErrorWithCode(error, OUT_OF_MEMORY_CODE)
            ? new ExtractionError('DOCUMENT_TOO_LARGE')
            : new ExtractionCrashError(error instanceof Error ? error.message : 'unknown'),
        );
      });
      worker.once('exit', (exitCode) => {
        fail(new ExtractionCrashError(`exited with code ${String(exitCode)}`));
      });

      const { payload, buffer } = prepareTransfer(bytes);
      const request: ExtractionRequest = { kind, bytes: payload };
      worker.postMessage(request, [buffer]);
    }),
});
