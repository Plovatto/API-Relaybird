import { vi } from 'vitest';
import { safeFetchPage, type Transport, type TransportResponse } from '../../src/lib/safe-fetch.js';
import type { HostResolver } from '../../src/lib/ssrf-guard.js';
import type { PageFetcher } from '../../src/modules/documents/index.js';

export const PUBLIC_IP = '93.184.216.34';

const encoder = new TextEncoder();

export const resolverFor =
  (answers: Record<string, string[]>): HostResolver =>
  (hostname) => {
    const answer = answers[hostname];
    return answer ? Promise.resolve(answer) : Promise.reject(new Error(`ENOTFOUND ${hostname}`));
  };

export const publicResolver: HostResolver = () => Promise.resolve([PUBLIC_IP]);

export interface Reply {
  status?: number;
  headers?: Record<string, string>;
  chunks?: Uint8Array[];
}

export const htmlReply = (text = '<html><body>hello</body></html>'): Reply => ({
  headers: { 'content-type': 'text/html; charset=utf-8' },
  chunks: [encoder.encode(text)],
});

export const MENU_LINK = 'Pricing menu link';

export const articleHtml = (paragraph: string, title = 'Shipping policy') => {
  const filler = Array.from(
    { length: 6 },
    (_, index) =>
      `<p>Section ${String(index + 1)} explains how parcels are packed, labelled, insured and handed to the carrier on time.</p>`,
  );
  return [
    `<html><head><title>${title}</title></head><body>`,
    `<nav><a href="/">Home</a> <a href="/pricing">${MENU_LINK}</a></nav>`,
    `<article><h1>${title}</h1><p>${paragraph}</p>${filler.join('')}</article>`,
    '</body></html>',
  ].join('');
};

export const stubFetchPage =
  (transport: Transport, resolver: HostResolver = publicResolver): PageFetcher =>
  (url) =>
    safeFetchPage(url, { resolver, transport });

export const redirectReply = (location: string, status = 302): Reply => ({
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

export const scripted = (replies: Reply[]) => {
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
