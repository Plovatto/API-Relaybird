import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { DOCUMENT_STATUS_EVENT, DocumentStatusPayloadSchema } from '../src/sockets/contracts.js';
import { acceptedDocumentId, uploadDocument } from '../test/helpers/document-requests.js';
import { findDocumentRow } from '../test/helpers/ingestion-harness.js';
import { collect, emitWithAck, type SocketTestServer } from '../test/helpers/socket-harness.js';
import {
  encryptedPdfFixture,
  readableDocxFixture,
  readablePdfFixture,
} from '../test/helpers/upload-files.js';
import { pause, waitUntil } from '../test/helpers/waiting.js';
import {
  KNOWLEDGE_BASE_TIMEOUT_MS,
  registerOwner,
  useKnowledgeBase,
} from './helpers/knowledge-base-harness.js';

const open = useKnowledgeBase();

const paragraph = () => `Shipping policy ${uuidv7()}: parcels leave the warehouse within two days.`;

const joinedClient = async (
  server: SocketTestServer,
  actor: { cookie: string; organizationId: string },
) => {
  const client = server.connect(actor.cookie);
  expect(await server.settle(client)).toBe('connected');
  const ack = await emitWithAck(client, 'org:join', { orgId: actor.organizationId });
  expect(ack).toEqual({ ok: true });
  return client;
};

const statusesFor = (received: readonly unknown[], documentId: string) =>
  received
    .map((payload) => DocumentStatusPayloadSchema.parse(payload))
    .filter((payload) => payload.documentId === documentId);

const isSettled = (received: readonly unknown[]) => (documentId: string) => {
  const last = statusesFor(received, documentId).at(-1);
  return last?.status === 'ready' || last?.status === 'failed';
};

describe('knowledge base realtime', { timeout: KNOWLEDGE_BASE_TIMEOUT_MS }, () => {
  it('RF-DOC-07 test-pg: a connected member receives every status change of its documents', async () => {
    const knowledgeBase = await open();
    const { app, db, server } = knowledgeBase;
    const owner = await registerOwner(app);
    const outsider = await registerOwner(app);
    const member = await joinedClient(server, owner);
    const otherOrganization = await joinedClient(server, outsider);
    const notJoined = server.connect(owner.cookie);
    expect(await server.settle(notJoined)).toBe('connected');
    const memberEvents = collect(member, DOCUMENT_STATUS_EVENT);
    const otherEvents = collect(otherOrganization, DOCUMENT_STATUS_EVENT);
    const notJoinedEvents = collect(notJoined, DOCUMENT_STATUS_EVENT);

    const pdfId = acceptedDocumentId(
      await uploadDocument(app, owner, readablePdfFixture(paragraph())),
    );
    const docxId = acceptedDocumentId(
      await uploadDocument(app, owner, readableDocxFixture(paragraph())),
    );
    const lockedId = acceptedDocumentId(await uploadDocument(app, owner, encryptedPdfFixture()));
    await knowledgeBase.drainJobs();
    await waitUntil(() => [pdfId, docxId, lockedId].every(isSettled(memberEvents)));
    await pause(100);

    for (const documentId of [pdfId, docxId]) {
      const sequence = statusesFor(memberEvents, documentId);
      const progress = sequence.map((payload) => payload.progress);
      expect(sequence[0]).toMatchObject({ status: 'queued', progress: 0, errorCode: null });
      expect(sequence[1]).toMatchObject({ status: 'processing', progress: 0, errorCode: null });
      expect(sequence.at(-1)).toMatchObject({ status: 'ready', progress: 100, errorCode: null });
      expect(sequence.slice(1, -1).every((payload) => payload.status === 'processing')).toBe(true);
      expect(progress).toEqual([...progress].sort((first, second) => first - second));
      expect(await findDocumentRow(db, documentId)).toMatchObject({
        status: 'ready',
        progress: 100,
      });
    }
    expect(statusesFor(memberEvents, lockedId)).toEqual([
      { documentId: lockedId, status: 'queued', progress: 0, errorCode: null },
      { documentId: lockedId, status: 'processing', progress: 0, errorCode: null },
      { documentId: lockedId, status: 'failed', progress: 0, errorCode: 'DOCUMENT_ENCRYPTED' },
    ]);
    expect(await findDocumentRow(db, lockedId)).toMatchObject({
      status: 'failed',
      errorCode: 'DOCUMENT_ENCRYPTED',
    });
    expect(otherEvents).toEqual([]);
    expect(notJoinedEvents).toEqual([]);
  });
});
