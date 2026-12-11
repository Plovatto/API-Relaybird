import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import {
  hostnameOf,
  resolvePublicAddresses,
  systemResolver,
  validateUrl,
  type HostResolver,
  type ResolvedAddress,
} from './ssrf-guard.js';
import { systemTimers, type Timers } from './timers.js';
import {
  RequestNotSentError,
  ResponseTooLargeError,
  UrlBlockedError,
  UrlTimeoutError,
  UrlUnreachableError,
} from './url-errors.js';

export const SAFE_FETCH_TIMEOUT_MS = 10_000;
const SAFE_FETCH_MAX_REDIRECTS = 3;
export const SAFE_FETCH_MAX_BYTES = 2 * 1024 * 1024;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const HTML_MEDIA_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const DEFAULT_PORTS = { 'http:': 80, 'https:': 443 } as const;

const REQUEST_HEADERS: Record<string, string> = {
  accept: 'text/html,application/xhtml+xml;q=0.9',
  'accept-encoding': 'identity',
  'user-agent': 'Relaybird-Importer/1.0',
};

type ResponseHeaders = Readonly<Record<string, string | string[] | undefined>>;

interface PinnedRequest {
  url: URL;
  address: ResolvedAddress;
  headers: Record<string, string>;
  signal: AbortSignal;
  method?: string;
  body?: Uint8Array;
}

export interface TransportResponse {
  status: number;
  headers: ResponseHeaders;
  body: AsyncIterable<Uint8Array>;
  destroy: () => void;
}

export type Transport = (request: PinnedRequest) => Promise<TransportResponse>;

export interface SafeFetchDeps {
  resolver?: HostResolver;
  transport?: Transport;
  timers?: Timers;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface FetchedPage {
  finalUrl: string;
  bytes: Uint8Array;
  contentType: string;
}

interface FetchContext {
  resolver: HostResolver;
  transport: Transport;
  signal: AbortSignal;
  maxBytes: number;
  maxRedirects: number;
}

const pinnedLookup =
  (pinned: ResolvedAddress): LookupFunction =>
  (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };

export const nodeTransport: Transport = ({ url, address, headers, signal, method, body }) =>
  new Promise<TransportResponse>((resolve, reject) => {
    const secure = url.protocol === 'https:';
    let ready = false;
    const request = (secure ? https : http).request(
      {
        protocol: url.protocol,
        hostname: hostnameOf(url),
        port: url.port === '' ? DEFAULT_PORTS[secure ? 'https:' : 'http:'] : url.port,
        path: `${url.pathname}${url.search}`,
        method: method ?? 'GET',
        headers,
        agent: false,
        signal,
        lookup: pinnedLookup(address),
      },
      (response) => {
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: response,
          destroy: () => {
            response.destroy();
          },
        });
      },
    );
    request.on('socket', (socket) => {
      socket.once(secure ? 'secureConnect' : 'connect', () => {
        ready = true;
      });
    });
    request.on('error', (error: Error) => {
      reject(ready ? error : new RequestNotSentError({ cause: error }));
    });
    if (body === undefined) request.end();
    else request.end(body);
  });

export const withAbort = async <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(new UrlTimeoutError());
    };
  });
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
};

const headerValue = (headers: ResponseHeaders, name: string): string | undefined => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

export const requestFirstReachable = async (
  addresses: readonly ResolvedAddress[],
  transport: Transport,
  signal: AbortSignal,
  request: Omit<PinnedRequest, 'address' | 'signal'>,
): Promise<TransportResponse> => {
  let failure: unknown;
  for (const address of addresses) {
    try {
      return await withAbort(transport({ ...request, address, signal }), signal);
    } catch (error) {
      if (signal.aborted) throw error;
      failure = error;
      if (request.body !== undefined && !(error instanceof RequestNotSentError)) break;
    }
  }
  throw new UrlUnreachableError('connection failed', { cause: failure });
};

const requestPinned = async (url: URL, context: FetchContext): Promise<TransportResponse> => {
  const addresses = await withAbort(resolvePublicAddresses(url, context.resolver), context.signal);
  return requestFirstReachable(addresses, context.transport, context.signal, {
    url,
    headers: REQUEST_HEADERS,
  });
};

export const withDeadline = async <T>(
  timers: Timers,
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> => {
  const controller = new AbortController();
  const cancelTimer = timers.set(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    cancelTimer();
  }
};

const nextHop = (current: URL, location: string | undefined): URL => {
  if (location === undefined) throw new UrlUnreachableError('redirect without a location');
  let target: URL;
  try {
    target = new URL(location, current);
  } catch {
    throw new UrlUnreachableError('redirect to an invalid location');
  }
  return validateUrl(target);
};

const collect = async (body: AsyncIterable<Uint8Array>, context: FetchContext) => {
  const iterator = body[Symbol.asyncIterator]();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const step = await withAbort(iterator.next(), context.signal);
    if (step.done) break;
    total += step.value.byteLength;
    if (total > context.maxBytes) throw new ResponseTooLargeError(context.maxBytes);
    chunks.push(step.value);
  }
  return Buffer.concat(chunks);
};

const readPage = async (
  url: URL,
  response: TransportResponse,
  context: FetchContext,
): Promise<FetchedPage> => {
  try {
    if (response.status < 200 || response.status > 299) {
      throw new UrlUnreachableError(`unexpected status ${String(response.status)}`);
    }
    const contentType = headerValue(response.headers, 'content-type');
    const mediaType = contentType?.split(';')[0]?.trim().toLowerCase();
    if (contentType === undefined || mediaType === undefined || !HTML_MEDIA_TYPES.has(mediaType)) {
      throw new UrlUnreachableError('not an HTML page');
    }
    if (Number(headerValue(response.headers, 'content-length')) > context.maxBytes) {
      throw new ResponseTooLargeError(context.maxBytes);
    }
    const bytes = await collect(response.body, context);
    return { finalUrl: url.href, bytes, contentType };
  } finally {
    response.destroy();
  }
};

const followRedirects = async (
  input: string | URL,
  context: FetchContext,
): Promise<FetchedPage> => {
  let url = validateUrl(input);
  for (let redirects = 0; ; redirects += 1) {
    const response = await requestPinned(url, context);
    if (!REDIRECT_STATUSES.has(response.status)) return readPage(url, response, context);
    response.destroy();
    if (redirects >= context.maxRedirects) throw new UrlUnreachableError('too many redirects');
    url = nextHop(url, headerValue(response.headers, 'location'));
  }
};

const isKnownFailure = (error: unknown): boolean =>
  error instanceof UrlBlockedError ||
  error instanceof UrlUnreachableError ||
  error instanceof ResponseTooLargeError;

export const safeFetchPage = async (
  input: string | URL,
  deps: SafeFetchDeps = {},
): Promise<FetchedPage> => {
  const {
    resolver = systemResolver,
    transport = nodeTransport,
    timers = systemTimers,
    timeoutMs = SAFE_FETCH_TIMEOUT_MS,
    maxBytes = SAFE_FETCH_MAX_BYTES,
    maxRedirects = SAFE_FETCH_MAX_REDIRECTS,
  } = deps;
  try {
    return await withDeadline(timers, timeoutMs, (signal) =>
      followRedirects(input, { resolver, transport, signal, maxBytes, maxRedirects }),
    );
  } catch (error) {
    if (isKnownFailure(error)) throw error;
    throw new UrlUnreachableError('request failed', { cause: error });
  }
};
