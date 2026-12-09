import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { UPLOAD_RATE_LIMIT } from '../../../src/config/documents.js';
import { PLAN_LIMITS } from '../../../src/config/plans.js';
import { chunks, documents, jobs } from '../../../src/database/schema/index.js';
import {
  SAFE_FETCH_MAX_BYTES,
  safeFetchPage,
  type Transport,
} from '../../../src/lib/safe-fetch.js';
import type { HostResolver } from '../../../src/lib/ssrf-guard.js';
import { UrlUnreachableError } from '../../../src/lib/url-errors.js';
import {
  createInlineExtractor,
  type TextExtractor,
} from '../../../src/modules/documents/extraction/text-extractor.js';
import type { DocumentIngestionDeps } from '../../../src/modules/documents/index.js';
import { documentKey, MemoryStorage } from '../../../src/storage/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { createAccount, type TestAccount } from '../../helpers/auth.js';
import { documentRow, ingestContext, setupIngestion } from '../../helpers/ingestion-setup.js';
import { buildDocument } from '../../helpers/knowledge-rows.js';
import { createRealtimeSpy, queuedEvent, statusesOf } from '../../helpers/realtime-spy.js';
import { only } from '../../helpers/rows.js';
import {
  htmlReply,
  PUBLIC_IP,
  redirectReply,
  resolverFor,
  scripted,
} from '../../helpers/stub-transport.js';
import { PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';
import { faqCsvFixture } from '../../helpers/upload-files.js';

type TestApp = ReturnType<typeof buildTestApp>;

interface ImportedDocument {
  id: string;
  title: string;
  sourceType: string;
  sourceUrl: string | null;
  status: string;
  sizeBytes: number;
}

const PAGE_URL = 'https://docs.example.com/help/shipping';
const PARAGRAPH = 'Delivery takes three business days across the whole country for every order.';
const NEW_PARAGRAPH = 'Delivery now takes two business days in every state of the country.';
const MENU_LINK = 'Pricing menu link';

const stubResolver = resolverFor({
  'docs.example.com': [PUBLIC_IP],
  'internal.example.com': ['10.0.0.7'],
});

let app: TestApp;
let storage: MemoryStorage;
let resolver: Mock<HostResolver>;
let spy: ReturnType<typeof createRealtimeSpy>;

const articleHtml = (paragraph: string, title = 'Shipping policy') => {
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

const UNTITLED_HTML = `<html><body><p>${PARAGRAPH}</p><p>${NEW_PARAGRAPH}</p></body></html>`;

const importUrl = (account: TestAccount, url: string, orgId = account.organizationId) =>
  request(app)
    .post(`/api/orgs/${orgId}/documents/url`)
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie)
    .send({ url });

const reprocess = (account: TestAccount, documentId: string) =>
  request(app)
    .post(`/api/orgs/${account.organizationId}/documents/${documentId}/reprocess`)
    .set('Origin', webOrigin)
    .set('Cookie', account.cookie);

const asDocument = (response: request.Response) => response.body as ImportedDocument;

const importPage = async (account: TestAccount, url = PAGE_URL): Promise<ImportedDocument> => {
  const response = await importUrl(account, url);
  expect(response.status).toBe(202);
  return asDocument(response);
};

const ingestionWith = (
  transport: Transport,
  overrides: Partial<Omit<DocumentIngestionDeps, 'storage'>> = {},
) =>
  setupIngestion(
    { fetchPage: (url) => safeFetchPage(url, { resolver: stubResolver, transport }), ...overrides },
    storage,
  );

const ingestPage = (documentId: string, html: string) =>
  ingestionWith(scripted([htmlReply(html)]).transport).handler(ingestContext(documentId));

const documentsOf = (organizationId: string) =>
  sharedDb().select().from(documents).where(eq(documents.organizationId, organizationId));

const chunksOf = (documentId: string) =>
  sharedDb()
    .select()
    .from(chunks)
    .where(eq(chunks.documentId, documentId))
    .orderBy(asc(chunks.position));

const storedText = async (organizationId: string, documentId: string) =>
  (await storage.get(documentKey(organizationId, documentId)))?.toString('utf8');

beforeEach(() => {
  storage = new MemoryStorage();
  resolver = vi.fn<HostResolver>(stubResolver);
  spy = createRealtimeSpy();
  app = buildTestApp({ storage, urlResolver: resolver, realtime: spy.realtime });
});

describe('URL import', { timeout: PGLITE_TIMEOUT_MS }, () => {
  it('RF-DOC-02 imports a page, stores the original HTML and indexes its main content', async () => {
    const owner = await createAccount(app);
    const html = articleHtml(PARAGRAPH);
    const { transport, requests } = scripted([htmlReply(html)]);

    const accepted = await importPage(owner, `${PAGE_URL}?lang=en#delivery`);

    expect(accepted).toMatchObject({
      sourceType: 'url',
      sourceUrl: `${PAGE_URL}?lang=en`,
      status: 'queued',
      sizeBytes: 0,
    });
    expect(storage.keys()).toEqual([]);
    const queued = (await sharedDb().select().from(jobs)).filter(
      (job) => job.type === 'document.ingest' && job.payload['documentId'] === accepted.id,
    );
    expect(only(queued)).toMatchObject({ payload: { documentId: accepted.id, revision: 1 } });

    await ingestionWith(transport).handler(ingestContext(accepted.id));

    expect(requests.map((entry) => entry.href)).toEqual([`${PAGE_URL}?lang=en`]);
    expect(await storedText(owner.organizationId, accepted.id)).toBe(html);
    expect(await documentRow(accepted.id)).toMatchObject({
      status: 'ready',
      errorCode: null,
      version: 1,
      sizeBytes: Buffer.byteLength(html),
    });
    const content = (await chunksOf(accepted.id)).map((row) => row.content).join('\n');
    expect(content).toContain(PARAGRAPH);
    expect(content).not.toContain(MENU_LINK);
  });

  it('RF-DOC-02 the title comes from the page and falls back to host and path', async () => {
    const owner = await createAccount(app);
    const titled = await importPage(owner, `${PAGE_URL}/titled`);
    const untitled = await importPage(owner, `${PAGE_URL}/untitled`);

    expect(titled.title).toBe('docs.example.com/help/shipping/titled');
    await ingestPage(titled.id, articleHtml(PARAGRAPH));
    await ingestPage(untitled.id, UNTITLED_HTML);

    expect(await documentRow(titled.id)).toMatchObject({
      status: 'ready',
      title: 'Shipping policy',
    });
    expect(await documentRow(untitled.id)).toMatchObject({
      status: 'ready',
      title: 'docs.example.com/help/shipping/untitled',
    });
  });

  it.each(['http://127.0.0.1/', 'http://10.0.0.1/', 'http://169.254.169.254/', 'http://[::1]/'])(
    'SEG-12 importing %s answers URL_BLOCKED and sends no request',
    async (url) => {
      const owner = await createAccount(app);

      const response = await importUrl(owner, url);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'URL_BLOCKED' });
      expect(resolver).not.toHaveBeenCalled();
      expect(await documentsOf(owner.organizationId)).toEqual([]);
    },
  );

  it('SEG-12 a host that resolves to a private address answers URL_BLOCKED', async () => {
    const owner = await createAccount(app);

    const blocked = await importUrl(owner, 'https://internal.example.com/admin');
    const otherPort = await importUrl(owner, 'https://docs.example.com:8443/help');
    const otherScheme = await importUrl(owner, 'file:///etc/passwd');

    for (const response of [blocked, otherPort, otherScheme]) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'URL_BLOCKED' });
    }
    expect(resolver).toHaveBeenCalledWith('internal.example.com');
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });

  it('SEG-12 a redirect to a private address fails the document with URL_BLOCKED', async () => {
    const owner = await createAccount(app);
    const accepted = await importPage(owner);
    const { transport, requests } = scripted([
      redirectReply('http://169.254.169.254/latest/meta-data'),
      htmlReply(),
    ]);
    const { events, handler } = ingestionWith(transport);

    await expect(handler(ingestContext(accepted.id))).resolves.toBeUndefined();

    expect(requests.map((entry) => entry.href)).toEqual([PAGE_URL]);
    expect(await documentRow(accepted.id)).toMatchObject({
      status: 'failed',
      errorCode: 'URL_BLOCKED',
    });
    expect(statusesOf(events).at(-1)).toMatchObject({ status: 'failed', errorCode: 'URL_BLOCKED' });
    expect(storage.keys()).toEqual([]);
  });

  it('RF-DOC-08 an unreachable page fails with URL_UNREACHABLE after the retries', async () => {
    const owner = await createAccount(app);
    const accepted = await importPage(owner);
    const refused = vi.fn<Transport>(() => Promise.reject(new Error('ECONNREFUSED')));
    const { handler } = ingestionWith(refused);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(handler(ingestContext(accepted.id, 1, { attempt }))).rejects.toBeInstanceOf(
        UrlUnreachableError,
      );
      expect(await documentRow(accepted.id)).toMatchObject({
        status: 'processing',
        errorCode: null,
      });
    }
    await expect(
      handler(ingestContext(accepted.id, 1, { attempt: 3, isFinalAttempt: true })),
    ).rejects.toBeInstanceOf(UrlUnreachableError);

    expect(refused).toHaveBeenCalledTimes(4);
    expect(await documentRow(accepted.id)).toMatchObject({
      status: 'failed',
      errorCode: 'URL_UNREACHABLE',
    });
  });

  it('RF-DOC-08 a page over 2 MB fails with DOCUMENT_TOO_LARGE without retry', async () => {
    const owner = await createAccount(app);
    const accepted = await importPage(owner);
    const { transport } = scripted([
      {
        headers: { 'content-type': 'text/html' },
        chunks: [new Uint8Array(SAFE_FETCH_MAX_BYTES + 1)],
      },
    ]);

    await expect(
      ingestionWith(transport).handler(ingestContext(accepted.id)),
    ).resolves.toBeUndefined();

    expect(await documentRow(accepted.id)).toMatchObject({
      status: 'failed',
      errorCode: 'DOCUMENT_TOO_LARGE',
    });
    expect(storage.keys()).toEqual([]);
  });

  it('RF-DOC-08 a page that is not HTML fails with URL_UNREACHABLE', async () => {
    const owner = await createAccount(app);
    const accepted = await importPage(owner);
    const { transport } = scripted([
      {
        headers: { 'content-type': 'application/pdf' },
        chunks: [new TextEncoder().encode('%PDF-1.4')],
      },
    ]);

    await expect(
      ingestionWith(transport).handler(
        ingestContext(accepted.id, 1, { attempt: 3, isFinalAttempt: true }),
      ),
    ).rejects.toBeInstanceOf(UrlUnreachableError);

    expect(await documentRow(accepted.id)).toMatchObject({
      status: 'failed',
      errorCode: 'URL_UNREACHABLE',
    });
    expect(storage.keys()).toEqual([]);
  });

  it('RF-DOC-05 the same URL with another fragment or default port answers DOCUMENT_DUPLICATE', async () => {
    const owner = await createAccount(app);
    const secure = await importPage(owner, 'https://Docs.Example.com/help#delivery');
    const plain = await importPage(owner, 'http://docs.example.com/help');

    const secureAgain = await importUrl(owner, 'https://docs.example.com:443/help#returns');
    const plainAgain = await importUrl(owner, 'HTTP://docs.example.com:80/help');

    expect(secureAgain.status).toBe(409);
    expect(secureAgain.body).toMatchObject({
      code: 'DOCUMENT_DUPLICATE',
      details: { documentId: secure.id },
    });
    expect(plainAgain.status).toBe(409);
    expect(plainAgain.body).toMatchObject({
      code: 'DOCUMENT_DUPLICATE',
      details: { documentId: plain.id },
    });
    expect(await documentsOf(owner.organizationId)).toHaveLength(2);
  });

  it('RF-DOC-09 refreshing a URL refetches and swaps atomically', async () => {
    const owner = await createAccount(app);
    const accepted = await importPage(owner);
    await ingestPage(accepted.id, articleHtml(PARAGRAPH));
    const versionsWhileProcessing: number[] = [];
    const inline = createInlineExtractor();
    const extractor: TextExtractor = {
      extract: async (kind, bytes) => {
        const rows = await chunksOf(accepted.id);
        versionsWhileProcessing.push(...new Set(rows.map((row) => row.documentVersion)));
        return inline.extract(kind, bytes);
      },
    };
    const newHtml = articleHtml(NEW_PARAGRAPH);
    const { transport, requests } = scripted([htmlReply(newHtml)]);

    const refreshed = await reprocess(owner, accepted.id);
    expect(refreshed.status).toBe(202);
    expect(refreshed.body).toMatchObject({ status: 'queued' });
    await ingestionWith(transport, { extractor }).handler(ingestContext(accepted.id, 2));

    expect(requests).toHaveLength(1);
    expect(versionsWhileProcessing).toEqual([1]);
    expect(await storedText(owner.organizationId, accepted.id)).toBe(newHtml);
    expect(await documentRow(accepted.id)).toMatchObject({ status: 'ready', version: 2 });
    const rows = await chunksOf(accepted.id);
    expect(new Set(rows.map((row) => row.documentVersion))).toEqual(new Set([2]));
    const content = rows.map((row) => row.content).join('\n');
    expect(content).toContain(NEW_PARAGRAPH);
    expect(content).not.toContain(PARAGRAPH);
  });

  it('RN-07 the storage limit at fetch time fails the document with PLAN_LIMIT_REACHED', async () => {
    const owner = await createAccount(app);
    const accepted = await importPage(owner);
    await sharedDb()
      .insert(documents)
      .values(
        buildDocument(owner.organizationId, {
          status: 'ready',
          sizeBytes: PLAN_LIMITS.free.storageBytes - 10,
        }),
      );
    const { transport } = scripted([htmlReply(articleHtml(PARAGRAPH))]);

    await expect(
      ingestionWith(transport).handler(ingestContext(accepted.id)),
    ).resolves.toBeUndefined();

    expect(await documentRow(accepted.id)).toMatchObject({
      status: 'failed',
      errorCode: 'PLAN_LIMIT_REACHED',
      sizeBytes: 0,
    });
    expect(storage.keys()).toEqual([]);
  });

  it('SEG-16 shares the upload rate limit of the organization', async () => {
    const owner = await createAccount(app);

    const statuses: number[] = [];
    for (let index = 0; index < UPLOAD_RATE_LIMIT.limit; index += 1) {
      statuses.push((await importUrl(owner, `${PAGE_URL}/${String(index)}`)).status);
    }
    const limited = await request(app)
      .post(`/api/orgs/${owner.organizationId}/documents/faq-csv`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .attach('file', faqCsvFixture().content, { filename: 'faq.csv' });

    expect(statuses.every((status) => status === 202 || status === 422)).toBe(true);
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('SEG-02 an agent gets FORBIDDEN', async () => {
    const owner = await createAccount(app);
    const agent = await createAccount(app, owner.organizationId, 'agent');

    const response = await importUrl(agent, PAGE_URL);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'FORBIDDEN' });
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });

  it('RN-01 importing into another organization answers NOT_FOUND', async () => {
    const owner = await createAccount(app);
    const outsider = await createAccount(app);

    const response = await importUrl(outsider, PAGE_URL, owner.organizationId);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND' });
    expect(await documentsOf(owner.organizationId)).toEqual([]);
  });
});

describe('URL import realtime status', () => {
  it('RF-DOC-02 publishes one queued status after the import and another after a reprocess', async () => {
    const owner = await createAccount(app);

    const accepted = await importPage(owner);
    expect(spy.publishedTo(owner.organizationId)).toEqual([
      queuedEvent(owner.organizationId, accepted.id),
    ]);

    await ingestPage(accepted.id, articleHtml(PARAGRAPH));
    const refreshed = await reprocess(owner, accepted.id);

    expect(refreshed.status).toBe(202);
    expect(spy.publishedTo(owner.organizationId)).toEqual([
      queuedEvent(owner.organizationId, accepted.id),
      queuedEvent(owner.organizationId, accepted.id),
    ]);
  });

  it('SEG-12 publishes nothing when the URL is blocked', async () => {
    const owner = await createAccount(app);

    const response = await importUrl(owner, 'http://127.0.0.1/');

    expect(response.status).toBe(400);
    expect(spy.publishedTo(owner.organizationId)).toEqual([]);
  });
});
