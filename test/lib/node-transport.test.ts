import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { nodeTransport } from '../../src/lib/safe-fetch.js';
import { RequestNotSentError } from '../../src/lib/url-errors.js';

const servers: Server[] = [];

const listen = (server: Server): Promise<number> =>
  new Promise((resolve) => {
    servers.push(server);
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as AddressInfo).port);
    });
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => {
      resolve();
    });
  });

const post = (port: number) =>
  nodeTransport({
    url: new URL(`http://127.0.0.1:${String(port)}/hook`),
    address: { address: '127.0.0.1', family: 4 },
    headers: { 'content-length': '2' },
    signal: new AbortController().signal,
    method: 'POST',
    body: Buffer.from('{}'),
  });

afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeServer));
});

describe('nodeTransport failures', () => {
  it('SEG-12 a refused connection is a RequestNotSentError', async () => {
    const probe = createServer();
    const port = await listen(probe);
    await closeServer(probe);

    const failure = await post(port).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RequestNotSentError);
    expect(failure).toMatchObject({ cause: { code: 'ECONNREFUSED' } });
  });

  it('SEG-12 a reset after the connection is not a RequestNotSentError', async () => {
    const port = await listen(
      createServer((request) => {
        request.socket.destroy();
      }),
    );

    const failure = await post(port).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(RequestNotSentError);
  });

  it('delivers the response of a healthy server', async () => {
    const port = await listen(
      createServer((_request, response) => {
        response.writeHead(204).end();
      }),
    );

    const response = await post(port);
    response.destroy();

    expect(response.status).toBe(204);
  });
});
