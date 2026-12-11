import {
  requestFirstReachable,
  withAbort,
  withDeadline,
  nodeTransport,
  type Transport,
  type TransportResponse,
} from './safe-fetch.js';
import {
  resolvePublicAddresses,
  systemResolver,
  validateUrl,
  type HostResolver,
  type ResolvedAddress,
} from './ssrf-guard.js';
import { systemTimers, type Timers } from './timers.js';
import { UrlTimeoutError, UrlUnreachableError } from './url-errors.js';

const SAFE_POST_TIMEOUT_MS = 5_000;
const SAFE_POST_MAX_RESPONSE_BYTES = 1024;

const LOOPBACK_ADDRESSES: ReadonlyMap<string, ResolvedAddress> = new Map<string, ResolvedAddress>([
  ['localhost', { address: '127.0.0.1', family: 4 }],
  ['127.0.0.1', { address: '127.0.0.1', family: 4 }],
  ['[::1]', { address: '::1', family: 6 }],
]);

const MANAGED_HEADERS = new Set([
  'content-length',
  'host',
  'transfer-encoding',
  'connection',
  'expect',
]);

export interface SafePostOptions {
  body: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxResponseBytes?: number;
  allowLoopback?: boolean;
  resolver?: HostResolver;
  transport?: Transport;
  timers?: Timers;
}

export interface SafePostResult {
  status: number;
  excerpt: string;
  durationMs: number;
}

const requestHeaders = (
  headers: Record<string, string>,
  length: number,
): Record<string, string> => {
  const allowed = Object.entries(headers).filter(
    ([name]) => !MANAGED_HEADERS.has(name.toLowerCase()),
  );
  return { ...Object.fromEntries(allowed), 'content-length': String(length) };
};

const loopbackAddress = (input: string | URL): ResolvedAddress | undefined => {
  try {
    return LOOPBACK_ADDRESSES.get(new URL(input).hostname);
  } catch {
    return undefined;
  }
};

const readExcerpt = async (
  response: TransportResponse,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> => {
  const iterator = response.body[Symbol.asyncIterator]();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const step = await withAbort(iterator.next(), signal);
      if (step.done) break;
      chunks.push(step.value);
      total += step.value.byteLength;
    }
  } catch (error) {
    if (error instanceof UrlTimeoutError) throw error;
    throw new UrlUnreachableError('response could not be read', { cause: error });
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, maxBytes), { stream: true });
};

export const safePost = async (
  input: string | URL,
  {
    body,
    headers = {},
    timeoutMs = SAFE_POST_TIMEOUT_MS,
    maxResponseBytes = SAFE_POST_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    resolver = systemResolver,
    transport = nodeTransport,
    timers = systemTimers,
  }: SafePostOptions,
): Promise<SafePostResult> => {
  const loopback = allowLoopback ? loopbackAddress(input) : undefined;
  const url = validateUrl(input, { anyPort: loopback !== undefined });
  const startedAt = Date.now();
  const payload = Buffer.from(body);
  return withDeadline(timers, timeoutMs, async (signal) => {
    const addresses = loopback
      ? [loopback]
      : await withAbort(resolvePublicAddresses(url, resolver), signal);
    const response = await requestFirstReachable(addresses, transport, signal, {
      url,
      method: 'POST',
      headers: requestHeaders(headers, payload.byteLength),
      body: payload,
    });
    try {
      const excerpt = await readExcerpt(response, maxResponseBytes, signal);
      return { status: response.status, excerpt, durationMs: Date.now() - startedAt };
    } finally {
      response.destroy();
    }
  });
};
