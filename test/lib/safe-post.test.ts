import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Transport, TransportResponse } from '../../src/lib/safe-fetch.js';
import { safePost } from '../../src/lib/safe-post.js';
import type { HostResolver } from '../../src/lib/ssrf-guard.js';
import {
  RequestNotSentError,
  UrlBlockedError,
  UrlTimeoutError,
  UrlUnreachableError,
} from '../../src/lib/url-errors.js';
import { createFakeTimers } from '../helpers/fake-timers.js';
import { PUBLIC_IP, publicResolver } from '../helpers/stub-transport.js';

const encoder = new TextEncoder();

interface SeenRequest {
  href: string;
  host: string;
  address: string;
  family: number;
  method: string | undefined;
  body: string | undefined;
  headers: Record<string, string>;
}

const replying = (status: number, chunks: Uint8Array[], headers: Record<string, string> = {}) => {
  const seen: SeenRequest[] = [];
  const destroy = vi.fn();
  const pulled = vi.fn();
  const transport: Transport = (request) => {
    seen.push({
      href: request.url.href,
      host: request.url.host,
      address: request.address.address,
      family: request.address.family,
      method: request.method,
      body: request.body === undefined ? undefined : new TextDecoder().decode(request.body),
      headers: request.headers,
    });
    const response: TransportResponse = {
      status,
      headers,
      body: (async function* () {
        for (const chunk of chunks) {
          pulled();
          yield await Promise.resolve(chunk);
        }
      })(),
      destroy,
    };
    return Promise.resolve(response);
  };
  return { transport, seen, destroy, pulled };
};

const neverAnswers: Transport = () => new Promise<TransportResponse>(() => undefined);

describe('SEG-12 safe post', () => {
  it('sends the body and headers and connects to the pinned address with the original host name', async () => {
    const { transport, seen } = replying(200, [encoder.encode('ok')]);

    const result = await safePost('https://hooks.example.com/in?x=1', {
      body: '{"a":1}',
      headers: { 'content-type': 'application/json', 'X-Signature': 'sig' },
      resolver: publicResolver,
      transport,
    });

    expect(result).toMatchObject({ status: 200, excerpt: 'ok' });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(seen).toEqual([
      {
        href: 'https://hooks.example.com/in?x=1',
        host: 'hooks.example.com',
        address: PUBLIC_IP,
        family: 4,
        method: 'POST',
        body: '{"a":1}',
        headers: {
          'content-type': 'application/json',
          'X-Signature': 'sig',
          'content-length': '7',
        },
      },
    ]);
  });

  it('computes the content length itself and ignores a caller supplied host', async () => {
    const { transport, seen } = replying(204, []);

    await safePost('https://hooks.example.com/', {
      body: 'café',
      headers: { 'Content-Length': '1', Host: 'internal.example' },
      resolver: publicResolver,
      transport,
    });

    expect(seen[0]?.headers).toEqual({ 'content-length': '5' });
  });

  it('SEG-12 drops the transfer-encoding, connection and expect headers a caller supplies', async () => {
    const { transport, seen } = replying(204, []);

    await safePost('https://hooks.example.com/', {
      body: '{}',
      headers: {
        'Transfer-Encoding': 'chunked',
        Connection: 'keep-alive',
        Expect: '100-continue',
        'X-Kept': 'yes',
      },
      resolver: publicResolver,
      transport,
    });

    expect(seen[0]?.headers).toEqual({ 'X-Kept': 'yes', 'content-length': '2' });
  });

  it('SEG-12 a POST is not repeated on the next address once the body may have been sent', async () => {
    const resolver: HostResolver = () => Promise.resolve([PUBLIC_IP, '93.184.216.35']);
    const attempts: string[] = [];
    const resetAfterSend: Transport = (request) => {
      attempts.push(request.address.address);
      return Promise.reject(new Error('ECONNRESET'));
    };

    await expect(
      safePost('https://hooks.example.com/', { body: '{}', resolver, transport: resetAfterSend }),
    ).rejects.toThrow(UrlUnreachableError);

    expect(attempts).toEqual([PUBLIC_IP]);
  });

  it('SEG-12 a POST moves to the next address when nothing was sent to the first one', async () => {
    const resolver: HostResolver = () => Promise.resolve([PUBLIC_IP, '93.184.216.35']);
    const attempts: string[] = [];
    const { transport: healthy } = replying(200, [encoder.encode('ok')]);
    const refusedFirst: Transport = (request) => {
      attempts.push(request.address.address);
      return attempts.length === 1
        ? Promise.reject(new RequestNotSentError({ cause: new Error('ECONNREFUSED') }))
        : healthy(request);
    };

    const result = await safePost('https://hooks.example.com/', {
      body: '{}',
      resolver,
      transport: refusedFirst,
    });

    expect(result.status).toBe(200);
    expect(attempts).toEqual([PUBLIC_IP, '93.184.216.35']);
  });

  it('SEG-12 safePost refuses 127.0.0.1, 10.x, 169.254.169.254 and [::1] without allowLoopback', async () => {
    const { transport, seen } = replying(200, []);

    for (const url of [
      'http://127.0.0.1/',
      'http://10.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://localhost:5678/',
    ]) {
      await expect(
        safePost(url, { body: '{}', resolver: publicResolver, transport }),
      ).rejects.toThrow(/blocked|port/i);
    }
    expect(seen).toEqual([]);
  });

  it('SEG-12 a hostname resolving to a private address is refused at send time', async () => {
    const resolver: HostResolver = () => Promise.resolve([PUBLIC_IP, '10.1.2.3']);
    const { transport, seen } = replying(200, []);

    await expect(
      safePost('https://hooks.example.com/', { body: '{}', resolver, transport }),
    ).rejects.toThrow(UrlBlockedError);
    expect(seen).toEqual([]);
  });

  it('SEG-12 refuses credentials, unsupported schemes and other ports', async () => {
    const { transport, seen } = replying(200, []);

    for (const url of [
      'https://user:pass@hooks.example.com/',
      'ftp://hooks.example.com/',
      'https://hooks.example.com:8443/',
    ]) {
      await expect(
        safePost(url, { body: '{}', resolver: publicResolver, transport }),
      ).rejects.toThrow(UrlBlockedError);
    }
    expect(seen).toEqual([]);
  });

  it('RF-HOOK-07 the address is resolved again on every call', async () => {
    const answers = [[PUBLIC_IP], ['10.0.0.9']];
    const resolver = vi.fn<HostResolver>(() => Promise.resolve(answers.shift() ?? ['10.0.0.9']));
    const { transport, seen } = replying(200, []);

    await safePost('https://hooks.example.com/', { body: '{}', resolver, transport });
    await expect(
      safePost('https://hooks.example.com/', { body: '{}', resolver, transport }),
    ).rejects.toThrow(UrlBlockedError);

    expect(resolver).toHaveBeenCalledTimes(2);
    expect(seen).toHaveLength(1);
  });

  it('RF-HOOK-02 a 301 is returned with its status and the Location is never requested', async () => {
    const { transport, seen, destroy } = replying(301, [], {
      location: 'https://elsewhere.example.com/',
    });

    const result = await safePost('https://hooks.example.com/', {
      body: '{}',
      resolver: publicResolver,
      transport,
    });

    expect(result).toMatchObject({ status: 301, excerpt: '' });
    expect(seen.map(({ href }) => href)).toEqual(['https://hooks.example.com/']);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('RF-HOOK-02 a server that answers after 5 s times out', async () => {
    const { timers, fire, scheduledDelays } = createFakeTimers();

    const pending = safePost('https://hooks.example.com/', {
      body: '{}',
      resolver: publicResolver,
      transport: neverAnswers,
      timers,
    });
    const assertion = expect(pending).rejects.toThrow(UrlTimeoutError);
    await vi.waitFor(() => {
      expect(scheduledDelays()).toEqual([5_000]);
    });
    fire();

    await assertion;
  });

  it('RF-HOOK-02 a timeout while reading the response is a timeout', async () => {
    const { timers, fire } = createFakeTimers();
    const reading = vi.fn();
    const stalled: Transport = () =>
      Promise.resolve({
        status: 200,
        headers: {},
        body: (async function* () {
          reading();
          yield await new Promise<Uint8Array>(() => undefined);
        })(),
        destroy: vi.fn(),
      });

    const pending = safePost('https://hooks.example.com/', {
      body: '{}',
      resolver: publicResolver,
      transport: stalled,
      timers,
    });
    const assertion = expect(pending).rejects.toThrow(UrlTimeoutError);
    await vi.waitFor(() => {
      expect(reading).toHaveBeenCalled();
    });
    fire();

    await assertion;
  });

  it('an unreachable host is a connection error, not a timeout', async () => {
    const refused: Transport = () => Promise.reject(new Error('ECONNREFUSED'));

    const failure = await safePost('https://hooks.example.com/', {
      body: '{}',
      resolver: publicResolver,
      transport: refused,
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(UrlUnreachableError);
    expect(failure).not.toBeInstanceOf(UrlTimeoutError);
  });

  it('reads only maxResponseBytes of a large response and destroys it', async () => {
    const chunk = encoder.encode('a'.repeat(512));
    const { transport, destroy, pulled } = replying(500, [chunk, chunk, chunk, chunk]);

    const result = await safePost('https://hooks.example.com/', {
      body: '{}',
      maxResponseBytes: 1024,
      resolver: publicResolver,
      transport,
    });

    expect(result.excerpt).toBe('a'.repeat(1024));
    expect(pulled).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('cuts a chunk that crosses the limit', async () => {
    const { transport } = replying(200, [encoder.encode('abcdefghij')]);

    const result = await safePost('https://hooks.example.com/', {
      body: '{}',
      maxResponseBytes: 4,
      resolver: publicResolver,
      transport,
    });

    expect(result.excerpt).toBe('abcd');
  });

  it('drops a multi-byte character cut by the limit instead of decoding half of it', async () => {
    const { transport } = replying(200, [encoder.encode('ab€')]);

    const result = await safePost('https://hooks.example.com/', {
      body: '{}',
      maxResponseBytes: 4,
      resolver: publicResolver,
      transport,
    });

    expect(result.excerpt).toBe('ab');
  });

  it('allowLoopback accepts http://localhost:5678 pinned to 127.0.0.1 without resolving', async () => {
    const resolver = vi.fn<HostResolver>(() => Promise.resolve(['10.0.0.1']));
    const { transport, seen } = replying(200, []);

    await safePost('http://localhost:5678/hook', {
      body: '{}',
      allowLoopback: true,
      resolver,
      transport,
    });
    await safePost('http://[::1]:5678/hook', {
      body: '{}',
      allowLoopback: true,
      resolver,
      transport,
    });

    expect(resolver).not.toHaveBeenCalled();
    expect(seen.map(({ host, address, family }) => ({ host, address, family }))).toEqual([
      { host: 'localhost:5678', address: '127.0.0.1', family: 4 },
      { host: '[::1]:5678', address: '::1', family: 6 },
    ]);
  });

  it('SEG-12 allowLoopback never opens other private addresses or other ports on public hosts', async () => {
    const { transport, seen } = replying(200, []);

    for (const url of [
      'http://10.0.0.1:5678/',
      'http://169.254.169.254/',
      'https://hooks.example.com:5678/',
      'http://user@localhost:5678/',
      'ftp://localhost/',
    ]) {
      await expect(
        safePost(url, { body: '{}', allowLoopback: true, resolver: publicResolver, transport }),
      ).rejects.toThrow(UrlBlockedError);
    }
    expect(seen).toEqual([]);
  });
});

describe('SEG-12 safe post over a real socket', () => {
  let server: Server | undefined;

  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    server = undefined;
  });

  const listen = async (handler: Parameters<typeof createServer>[1]) => {
    const created = createServer(handler);
    server = created;
    await new Promise<void>((resolve) => {
      created.listen(0, '127.0.0.1', resolve);
    });
    return (created.address() as AddressInfo).port;
  };

  it('posts the body and does not follow a redirect', async () => {
    const received: {
      method: string | undefined;
      host: string | undefined;
      body: string;
      length: string | undefined;
    }[] = [];
    let followed = false;
    const port = await listen((request, response) => {
      if (request.url === '/target') {
        followed = true;
        response.end('followed');
        return;
      }
      const parts: Buffer[] = [];
      request.on('data', (part: Buffer) => parts.push(part));
      request.on('end', () => {
        received.push({
          method: request.method,
          host: request.headers.host,
          body: Buffer.concat(parts).toString(),
          length: request.headers['content-length'],
        });
        response.writeHead(302, { location: '/target' });
        response.end();
      });
    });

    const result = await safePost(`http://localhost:${String(port)}/in`, {
      body: '{"hello":"world"}',
      headers: { 'content-type': 'application/json' },
      allowLoopback: true,
    });

    expect(result.status).toBe(302);
    expect(followed).toBe(false);
    expect(received).toEqual([
      {
        method: 'POST',
        host: `localhost:${String(port)}`,
        body: '{"hello":"world"}',
        length: '17',
      },
    ]);
  });
});
