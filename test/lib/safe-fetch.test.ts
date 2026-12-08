import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  nodeTransport,
  safeFetchPage,
  SAFE_FETCH_MAX_BYTES,
  SAFE_FETCH_TIMEOUT_MS,
  type Transport,
  type TransportResponse,
} from '../../src/lib/safe-fetch.js';
import type { HostResolver } from '../../src/lib/ssrf-guard.js';
import {
  ResponseTooLargeError,
  UrlBlockedError,
  UrlUnreachableError,
} from '../../src/lib/url-errors.js';
import { createFakeTimers } from '../helpers/fake-timers.js';

const PUBLIC_IP = '93.184.216.34';
const encoder = new TextEncoder();

const resolverFor =
  (answers: Record<string, string[]>): HostResolver =>
  (hostname) => {
    const answer = answers[hostname];
    return answer ? Promise.resolve(answer) : Promise.reject(new Error(`ENOTFOUND ${hostname}`));
  };

const publicResolver: HostResolver = () => Promise.resolve([PUBLIC_IP]);

interface Reply {
  status?: number;
  headers?: Record<string, string>;
  chunks?: Uint8Array[];
}

const htmlReply = (text = '<html><body>hello</body></html>'): Reply => ({
  headers: { 'content-type': 'text/html; charset=utf-8' },
  chunks: [encoder.encode(text)],
});

const redirectReply = (location: string, status = 302): Reply => ({
  status,
  headers: { location },
});

const toResponse = (reply: Reply, destroy: () => void): TransportResponse => {
  const chunks = reply.chunks ?? [];
  return {
    status: reply.status ?? 200,
    headers: reply.headers ?? {},
    body: (async function* () {
      for (const chunk of chunks) yield await Promise.resolve(chunk);
    })(),
    destroy,
  };
};

const scripted = (replies: Reply[]) => {
  const requests: { href: string; host: string; address: string; family: number }[] = [];
  const destroy = vi.fn();
  const transport: Transport = (request) => {
    requests.push({
      href: request.url.href,
      host: request.url.host,
      address: request.address.address,
      family: request.address.family,
    });
    const reply = replies[requests.length - 1];
    if (!reply) return Promise.reject(new Error('unexpected request'));
    return Promise.resolve(toResponse(reply, destroy));
  };
  return { transport, requests, destroy };
};

const neverAnswers: Transport = () => new Promise<TransportResponse>(() => undefined);

describe('SEG-12 safe page fetch', () => {
  it('returns the final URL, the bytes and the content type of an HTML page', async () => {
    const { transport } = scripted([htmlReply('<p>hello</p>')]);

    const page = await safeFetchPage('https://example.com/a?b=1#frag', {
      resolver: publicResolver,
      transport,
    });

    expect(page.finalUrl).toBe('https://example.com/a?b=1#frag');
    expect(page.contentType).toBe('text/html; charset=utf-8');
    expect(new TextDecoder().decode(page.bytes)).toBe('<p>hello</p>');
  });

  it('SEG-12 connects to the validated address even when DNS changes', async () => {
    const answers = [[PUBLIC_IP], ['10.0.0.5'], ['127.0.0.1']];
    const resolver = vi.fn<HostResolver>(() => Promise.resolve(answers.shift() ?? ['127.0.0.1']));
    const { transport, requests } = scripted([htmlReply()]);

    await safeFetchPage('https://example.com/page', { resolver, transport });

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([
      { href: 'https://example.com/page', host: 'example.com', address: PUBLIC_IP, family: 4 },
    ]);
  });

  it('pins every hop to its own vetted address and keeps its original host', async () => {
    const resolver = resolverFor({
      'a.example.com': ['93.184.216.34'],
      'b.example.com': ['2606:4700::1'],
    });
    const { transport, requests } = scripted([
      redirectReply('https://b.example.com/next'),
      htmlReply(),
    ]);

    const page = await safeFetchPage('http://a.example.com/start', { resolver, transport });

    expect(page.finalUrl).toBe('https://b.example.com/next');
    expect(requests.map(({ host, address, family }) => ({ host, address, family }))).toEqual([
      { host: 'a.example.com', address: '93.184.216.34', family: 4 },
      { host: 'b.example.com', address: '2606:4700::1', family: 6 },
    ]);
  });

  it('tries the next vetted address when the first one cannot be reached', async () => {
    const resolver: HostResolver = () => Promise.resolve([PUBLIC_IP, '8.8.8.8']);
    const seen: string[] = [];
    const { transport: working } = scripted([htmlReply()]);
    const transport: Transport = (request) => {
      seen.push(request.address.address);
      return seen.length === 1 ? Promise.reject(new Error('ECONNREFUSED')) : working(request);
    };

    await safeFetchPage('https://example.com/', { resolver, transport });

    expect(seen).toEqual([PUBLIC_IP, '8.8.8.8']);
  });

  it('SEG-12 blocks private literals and sends no request', async () => {
    const { transport, requests } = scripted([htmlReply()]);

    for (const url of [
      'http://127.0.0.1/',
      'http://10.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://2130706433/',
    ]) {
      await expect(safeFetchPage(url, { resolver: publicResolver, transport })).rejects.toThrow(
        UrlBlockedError,
      );
    }
    expect(requests).toEqual([]);
  });

  it('SEG-12 blocks a host that resolves to one public and one private address', async () => {
    const resolver: HostResolver = () => Promise.resolve([PUBLIC_IP, '192.168.1.10']);
    const { transport, requests } = scripted([htmlReply()]);

    await expect(safeFetchPage('https://example.com/', { resolver, transport })).rejects.toThrow(
      UrlBlockedError,
    );
    expect(requests).toEqual([]);
  });

  it.each([
    'ftp://example.com/file',
    'file:///etc/passwd',
    'http://example.com:8080/',
    'http://user:pw@example.com/',
  ])('SEG-12 blocks %s before any lookup', async (url) => {
    const resolver = vi.fn(publicResolver);
    const { transport, requests } = scripted([htmlReply()]);

    await expect(safeFetchPage(url, { resolver, transport })).rejects.toThrow(UrlBlockedError);
    expect(resolver).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it.each([
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://internal.example.com/',
    'ftp://example.com/file',
    'http://example.com:8080/',
  ])('SEG-12 a redirect to %s is blocked', async (location) => {
    const resolver = resolverFor({
      'example.com': [PUBLIC_IP],
      'internal.example.com': ['10.0.0.9'],
    });
    const { transport, requests } = scripted([redirectReply(location), htmlReply()]);

    await expect(safeFetchPage('https://example.com/', { resolver, transport })).rejects.toThrow(
      UrlBlockedError,
    );
    expect(requests).toHaveLength(1);
  });

  it('follows a relative redirect and reports the final URL', async () => {
    const { transport } = scripted([redirectReply('/moved', 301), htmlReply()]);

    const page = await safeFetchPage('https://example.com/old', {
      resolver: publicResolver,
      transport,
    });

    expect(page.finalUrl).toBe('https://example.com/moved');
  });

  it('follows 3 redirects and fails the 4th as unreachable', async () => {
    const allowed = scripted([
      redirectReply('/1'),
      redirectReply('/2', 307),
      redirectReply('/3', 308),
      htmlReply(),
    ]);
    const page = await safeFetchPage('https://example.com/', {
      resolver: publicResolver,
      transport: allowed.transport,
    });
    expect(page.finalUrl).toBe('https://example.com/3');

    const tooMany = scripted([
      redirectReply('/1'),
      redirectReply('/2'),
      redirectReply('/3'),
      redirectReply('/4'),
      htmlReply(),
    ]);
    await expect(
      safeFetchPage('https://example.com/', {
        resolver: publicResolver,
        transport: tooMany.transport,
      }),
    ).rejects.toThrow(UrlUnreachableError);
    expect(tooMany.requests).toHaveLength(4);
  });

  it('fails a redirect without a usable location as unreachable', async () => {
    const missing = scripted([{ status: 302 }]);
    const invalid = scripted([redirectReply('http://')]);

    await expect(
      safeFetchPage('https://example.com/', {
        resolver: publicResolver,
        transport: missing.transport,
      }),
    ).rejects.toThrow(UrlUnreachableError);
    await expect(
      safeFetchPage('https://example.com/', {
        resolver: publicResolver,
        transport: invalid.transport,
      }),
    ).rejects.toThrow(UrlUnreachableError);
  });

  it('SEG-12 times out after 10 seconds while connecting', async () => {
    const fakeTimers = createFakeTimers();

    const result = safeFetchPage('https://example.com/', {
      resolver: publicResolver,
      transport: neverAnswers,
      timers: fakeTimers.timers,
    });
    const assertion = expect(result).rejects.toThrow(UrlUnreachableError);
    expect(fakeTimers.scheduledDelays()).toEqual([SAFE_FETCH_TIMEOUT_MS]);
    await new Promise((resolve) => setImmediate(resolve));
    fakeTimers.fire();

    await assertion;
  });

  it('SEG-12 times out while the DNS answer never arrives', async () => {
    const fakeTimers = createFakeTimers();
    const resolver: HostResolver = () => new Promise<string[]>(() => undefined);

    const result = safeFetchPage('https://example.com/', {
      resolver,
      transport: neverAnswers,
      timers: fakeTimers.timers,
    });
    const assertion = expect(result).rejects.toThrow(UrlUnreachableError);
    fakeTimers.fire();

    await assertion;
  });

  it('SEG-12 times out while the body stalls and releases the connection', async () => {
    const fakeTimers = createFakeTimers();
    const destroy = vi.fn();
    const stalled: Transport = () =>
      Promise.resolve({
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: {
          [Symbol.asyncIterator]: () => ({
            next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
          }),
        },
        destroy,
      });

    const result = safeFetchPage('https://example.com/', {
      resolver: publicResolver,
      transport: stalled,
      timers: fakeTimers.timers,
    });
    const assertion = expect(result).rejects.toThrow(UrlUnreachableError);
    await new Promise((resolve) => setImmediate(resolve));
    fakeTimers.fire();

    await assertion;
    expect(destroy).toHaveBeenCalled();
  });

  it('cancels the timeout once the page arrived', async () => {
    const fakeTimers = createFakeTimers();
    const { transport } = scripted([htmlReply()]);

    await safeFetchPage('https://example.com/', {
      resolver: publicResolver,
      transport,
      timers: fakeTimers.timers,
    });

    expect(fakeTimers.active()).toEqual([]);
  });

  it('SEG-12 cuts a body over 2 MB and raises too-large', async () => {
    const megabyte = new Uint8Array(1024 * 1024);
    const { transport, destroy } = scripted([
      {
        headers: { 'content-type': 'text/html' },
        chunks: [megabyte, megabyte, new Uint8Array(1)],
      },
    ]);

    await expect(
      safeFetchPage('https://example.com/', { resolver: publicResolver, transport }),
    ).rejects.toThrow(ResponseTooLargeError);
    expect(destroy).toHaveBeenCalled();
  });

  it('accepts a body of exactly 2 MB', async () => {
    const megabyte = new Uint8Array(1024 * 1024);
    const { transport } = scripted([
      { headers: { 'content-type': 'text/html' }, chunks: [megabyte, megabyte] },
    ]);

    const page = await safeFetchPage('https://example.com/', {
      resolver: publicResolver,
      transport,
    });

    expect(page.bytes.byteLength).toBe(SAFE_FETCH_MAX_BYTES);
  });

  it('rejects a declared content length over 2 MB without reading the body', async () => {
    const { transport, destroy } = scripted([
      {
        headers: {
          'content-type': 'text/html',
          'content-length': String(SAFE_FETCH_MAX_BYTES + 1),
        },
        chunks: [encoder.encode('<p>x</p>')],
      },
    ]);

    await expect(
      safeFetchPage('https://example.com/', { resolver: publicResolver, transport }),
    ).rejects.toThrow(ResponseTooLargeError);
    expect(destroy).toHaveBeenCalled();
  });

  it.each([404, 410, 500, 503])('fails status %i as unreachable', async (status) => {
    const { transport } = scripted([{ ...htmlReply(), status }]);

    await expect(
      safeFetchPage('https://example.com/', { resolver: publicResolver, transport }),
    ).rejects.toThrow(UrlUnreachableError);
  });

  it.each(['application/pdf', 'text/plain', 'application/json', 'image/png'])(
    'fails the content type %s as unreachable',
    async (contentType) => {
      const { transport } = scripted([
        { headers: { 'content-type': contentType }, chunks: [encoder.encode('data')] },
      ]);

      await expect(
        safeFetchPage('https://example.com/', { resolver: publicResolver, transport }),
      ).rejects.toThrow(UrlUnreachableError);
    },
  );

  it('fails a response without a content type as unreachable', async () => {
    const { transport } = scripted([{ chunks: [encoder.encode('<p>x</p>')] }]);

    await expect(
      safeFetchPage('https://example.com/', { resolver: publicResolver, transport }),
    ).rejects.toThrow(UrlUnreachableError);
  });

  it.each(['text/html', 'TEXT/HTML; charset=ISO-8859-1', 'application/xhtml+xml'])(
    'accepts the content type %s',
    async (contentType) => {
      const { transport } = scripted([
        { headers: { 'content-type': contentType }, chunks: [encoder.encode('<p>x</p>')] },
      ]);

      const page = await safeFetchPage('https://example.com/', {
        resolver: publicResolver,
        transport,
      });

      expect(page.contentType).toBe(contentType);
    },
  );

  it('wraps transport failures and lookup failures as unreachable', async () => {
    const failing: Transport = () => Promise.reject(new Error('ECONNRESET'));
    const unresolved = resolverFor({});

    await expect(
      safeFetchPage('https://example.com/', { resolver: publicResolver, transport: failing }),
    ).rejects.toThrow(UrlUnreachableError);
    await expect(
      safeFetchPage('https://example.com/', { resolver: unresolved, transport: failing }),
    ).rejects.toThrow(UrlUnreachableError);
  });
});

describe('SEG-12 node transport', () => {
  let server: Server | undefined;

  afterEach(async () => {
    const running = server;
    server = undefined;
    if (running) {
      running.closeAllConnections();
      await new Promise((resolve) => running.close(resolve));
    }
  });

  const listen = async (hostHeaders: string[]) => {
    const created = createServer((request, response) => {
      hostHeaders.push(request.headers.host ?? '');
      response.setHeader('content-type', 'text/html');
      response.end('<p>pinned</p>');
    });
    server = created;
    await new Promise<void>((resolve) => {
      created.listen(0, '127.0.0.1', resolve);
    });
    return (created.address() as AddressInfo).port;
  };

  it('connects to the pinned address while Host keeps the original hostname', async () => {
    const hostHeaders: string[] = [];
    const port = await listen(hostHeaders);

    const response = await nodeTransport({
      url: new URL(`http://never-resolved.invalid:${String(port)}/x`),
      address: { address: '127.0.0.1', family: 4 },
      headers: { accept: 'text/html' },
      signal: new AbortController().signal,
    });
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body) chunks.push(chunk);

    expect(response.status).toBe(200);
    expect(Buffer.concat(chunks).toString()).toBe('<p>pinned</p>');
    expect(hostHeaders).toEqual([`never-resolved.invalid:${String(port)}`]);
  });

  it('rejects when the signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      nodeTransport({
        url: new URL('http://never-resolved.invalid/'),
        address: { address: '127.0.0.1', family: 4 },
        headers: {},
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });
});
